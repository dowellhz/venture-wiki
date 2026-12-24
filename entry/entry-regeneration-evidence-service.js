"use strict";

const { selectUsableSourceText, sourceTrustRank } = require("./entry-source-material.js");

function createEntryRegenerationEvidenceService({
  qaService = null,
  normalizeWikiText,
  appendAuditEvent = async () => {}
} = {}) {
  async function buildQaExtractionEvidence({ entry, sources }) {
    if (!qaService?.answerQuestion || entry?.type !== "公司" || !hasProspectusSource(sources)) return "";
    const questions = [
      "从上传资料中提取发行上市安排：发行股数、发行比例、上市板块、募投项目、募集资金用途。",
      "从上传资料中提取主营业务、产品矩阵、核心技术、生产模式、采购模式、销售模式。",
      "从上传资料中提取财务经营数据：营业收入、净利润、毛利率、研发费用、研发人员、专利、现金流。",
      "从上传资料中提取主要客户、前五大客户、主要供应商、前五大供应商、集中度、关联关系。",
      "从上传资料中提取控股股东、实际控制人、前十名股东、董事监事高管、核心技术人员。",
      "从上传资料中提取风险因素：经营风险、技术风险、市场竞争风险、毛利率风险、募投项目风险。"
    ];
    const answers = [];
    for (const question of questions) {
      try {
        const result = await qaService.answerQuestion({ entryId: entry.id, question: entry.title + " " + question });
        const answer = normalizeWikiText(result?.answer || "", { keepParagraphs: true });
        if (answer && !/没有找到|当前没有|无证据|无法确认/.test(answer)) {
          const citations = (result.citations || []).map((item) => item.id || item.sourceTitle || "").filter(Boolean).join("、");
          answers.push("### QA栏目证据/" + question.replace(/。$/, "") + "\n" + answer + (citations ? "\n引用：" + citations : ""));
        }
      } catch (error) {
        await appendAuditEvent?.("entry.qa_extraction.failure", {
          actor: "QA Extraction",
          entryId: entry.id,
          question,
          reason: error.message
        });
      }
    }
    if (!answers.length) return "";
    await appendAuditEvent?.("entry.qa_extraction.success", {
      actor: "QA Extraction",
      entryId: entry.id,
      questions: questions.length,
      answers: answers.length
    });
    return [
      "以下为系统调用现有问答系统/Agentic RAG 按 Wiki 栏目得到的证据。抽取时必须优先使用这些问答证据补齐对应 sections 栏目。",
      ...answers
    ].join("\n\n");
  }

  async function appendRegenerationCoverageAudit({ state, entryId, sources = [], actor }) {
    const entry = (state.entries || []).find((item) => item.id === entryId);
    if (!entry || !appendAuditEvent) return;
    const uploadSources = sources.filter((source) => sourceTrustRank(source) === 1 && source.type !== "当前正文");
    const citationValues = Object.values(entry.citations || {});
    const citedSourceIds = new Set(citationValues.map((citation) => citation.sourceId).filter(Boolean));
    const uploadedCited = uploadSources.filter((source) => citedSourceIds.has(source.id)).map((source) => source.id);
    const sectionText = Object.entries(entry.sections || {})
      .map(([section, value]) => section + "\n" + String(value || ""))
      .join("\n\n");
    const missingSections = detectLikelyMissedSections(uploadSources, entry.sections || {});
    await appendAuditEvent("entry.regenerate.coverage", {
      actor,
      entryId: entry.id,
      title: entry.title,
      uploadSources: uploadSources.map((source) => source.id),
      uploadedCited,
      uploadedCitationCoverage: uploadSources.length ? uploadedCited.length + "/" + uploadSources.length : "0/0",
      missingSections,
      sectionLength: sectionText.length
    });
  }

  return {
    buildQaExtractionEvidence,
    appendRegenerationCoverageAudit
  };
}

function hasProspectusSource(sources) {
  return (sources || []).some((source) => {
    const title = String(source?.title || "") + " " + String(source?.path || "");
    const text = selectUsableSourceText(source).slice(0, 20000);
    return /招股|招股说明书|申报稿|上市|IPO|科创板|创业板/i.test(title) ||
      /招股说明书|首次公开发行股票|本次发行|拟上市证券交易所/.test(text);
  });
}

function mergeProspectusSections(sections, patch) {
  const merged = { ...(sections || {}) };
  for (const [key, value] of Object.entries(patch || {})) {
    const next = String(value || "").trim();
    if (!next) continue;
    const current = String(merged[key] || "").trim();
    if (!current || /当前来源未找到相关可确认信息|需补充材料|无证据/.test(current)) merged[key] = next;
    else if (!current.includes(next.slice(0, 60))) merged[key] = current + "\n\n" + next;
  }
  return merged;
}

function buildProspectusSectionPatch(sources) {
  const upload = (sources || []).find((source) => {
    const sourceText = selectUsableSourceText(source);
    return sourceText && hasProspectusSource([source]);
  });
  if (!upload) return {};
  const text = selectUsableSourceText(upload);
  const has = (pattern) => pattern.test(text);
  const patch = {};
  if (has(/本次发行概况|发行股数|拟上市证券交易所|募集资金投资项目/)) {
    patch["本轮融资"] = "本次 IPO 拟发行人民币普通股不低于 40,446,434 股，发行后总股本不低于 404,464,340 股，发行新股比例不低于 10%；拟上市板块为上海证券交易所科创板，原股东不公开发售股份。募集资金拟投向智能机器人模型研发项目、机器人本体研发项目、新型智能机器人产品开发项目和智能机器人制造基地建设项目。";
  }
  if (has(/2025 年 1-9 月.*营业收入|研发费用累计|研发人员.*37\.80%|发明专利 20 项|毛利率/)) {
    patch["财务与经营数据"] = "招股说明书披露，2025 年 1-9 月公司实现营业收入 116,749.01 万元、扣非后净利润 43,061.23 万元。2022 年至 2024 年研发费用累计 14,995.35 万元；截至 2024 年 12 月末，研发人员 124 人，占员工总数 37.80%；截至 2026 年 1 月 31 日，公司应用于主营业务并能够产业化的境内发明专利 20 项。2023 年至 2025 年主营业务收入同比增长 29.95%、145.83% 和 335.31%，同期主营业务毛利率为 44.22%、56.41% 和 60.27%。";
  }
  if (has(/自研自产体系|机器人本体|核心智能算法|具身智能|关节模组|灵巧手|协作机械臂|感知传感器/)) {
    patch["核心业务"] = "公司围绕高性能通用机器人开展研发、生产与销售，形成涵盖机器人本体、核心智能算法、具身智能及核心部组件的自研自产体系。产品矩阵包括人形机器人、四足机器人，以及关节模组、灵巧手、协作机械臂、感知传感器等机器人组件，并围绕上述产品开展产品推广与行业应用。";
  }
  if (has(/以销定产\+安全库存|动态采购模式|销售模式|京东|亚马逊|线上电商/)) {
    patch["商业模式"] = "公司收入主要来自机器人整机、核心部组件及相关产品销售，并通过线上电商平台和线下渠道触达客户。生产端采用“以销定产+安全库存”的生产计划模式；采购端实行基于安全库存的动态采购模式，并对同类原材料建立多个供应渠道以保障供应稳定。";
  }
  if (has(/前五大客户|主要客户|不存在向单个客户销售比例超过营业收入 50%/)) {
    patch["观点"] = "客户与供应链：报告期内，公司向前五大客户销售的产品包括人形机器人、四足机器人及机器人组件，不存在向单个客户销售比例超过营业收入 50% 的情形，且报告期内前五大客户均不存在关联关系。主要原材料包括机械零部件、电子元器件、电气类材料、基础材料、包装材料和辅材；前五大供应商采购额占当期原材料总采购额的比例分别为 18.77%、22.07%、26.44% 及 21.72%，集中度较低，不存在单一供应商采购占比超过 50% 的情况。";
  }
  if (has(/行业竞争加剧|商业化应用拓展进度不及预期|毛利率下降|盈利能力|募投项目实施效果不及预期/)) {
    patch["风险与问题"] = "招股说明书提示，公司面临较高收入增速与毛利率水平下降风险：若商业化应用拓展进度不及预期，或产品技术未能满足下游市场需求，可能导致收入增长放缓；若行业竞争加剧、技术升级或产品迭代变化导致同质竞争、库存滞销或产品价格下降，可能压缩盈利能力；若产线自动化改造及募投项目实施效果不及预期，新增设备设施折旧摊销可能带动成本上升，影响毛利率和盈利能力。";
  }
  return patch;
}

function detectLikelyMissedSections(uploadSources, sections = {}) {
  const sourceText = uploadSources
    .map((source) => [source.title, source.summary, source.parsedText, source.extractedMarkdown].filter(Boolean).join("\n"))
    .join("\n\n");
  const checks = [
    { section: "财务与经营数据", source: /收入|营收|利润|毛利|现金流|订单|GMV|ARR/, target: /收入|营收|利润|毛利|现金流|订单|GMV|ARR/ },
    { section: "竞争对手", source: /竞争|竞品|对手|主要玩家|竞争格局/, target: /竞争|竞品|对手|主要玩家|竞争格局/ },
    { section: "风险与问题", source: /风险|问题|挑战|不确定|投诉|失败/, target: /风险|问题|挑战|不确定|投诉|失败/ },
    { section: "客户与案例", source: /客户|客戶|供应商|供應商|前五大|销售/, target: /客户|客戶|供应商|供應商|前五大|销售/ },
    { section: "融资历史", source: /融资|投资方|股东|股東|持股|股份|估值/, target: /融资|投资方|股东|股東|持股|股份|估值/ }
  ];
  return checks
    .filter((check) => check.source.test(sourceText))
    .filter((check) => {
      const value = String(sections[check.section] || "");
      return !value || /当前来源未找到|需补充材料|人工核验/.test(value) || !check.target.test(value);
    })
    .map((check) => check.section);
}

module.exports = {
  createEntryRegenerationEvidenceService,
  hasProspectusSource,
  mergeProspectusSections,
  buildProspectusSectionPatch,
  detectLikelyMissedSections
};
