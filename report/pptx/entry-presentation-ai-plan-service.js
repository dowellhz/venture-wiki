"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  normalizeAiPresentationPlan
} = require("./entry-presentation-ai-plan-schema.js");
const {
  buildEntryPresentationSourceDocument
} = require("./entry-presentation-source-document.js");
const {
  buildVcDesignPrompt,
  VC_PRESENTATION_DESIGN_PLAYBOOK
} = require("./presentation-vc-design-playbook.js");
const {
  createPresentationInvestmentInsightService
} = require("./presentation-investment-insight-service.js");

function createEntryPresentationAiPlanService({
  structuredJsonModelService = null,
  investmentInsightService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const insightService = investmentInsightService || createPresentationInvestmentInsightService({
    structuredJsonModelService,
    appendAuditEvent
  });

  async function createPlan({ entry = {}, state = {}, basisPlan = {} } = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) return Result.fail("PPT 结构化规划模型未配置");
    if (!isAiPresentationCandidate(entry)) return Result.fail("当前条目不需要 AI PPT 规划");
    const sourceDocument = buildEntryPresentationSourceDocument(entry, state);
    if (!sourceDocument.sourceText) return Result.fail("PPT 规划输入为空");
    const insightResult = await insightService.extract({ entry, sourceDocument }, context).catch((error) => (
      Result.fail(error)
    ));
    const planningSourceDocument = insightResult.ok
      ? { ...sourceDocument, investmentInsights: insightResult.dossier }
      : sourceDocument;
    await audit.record("entry.presentation.ai_plan_started", {
      actor: "PPT 内容规划",
      entryId: entry.id || "",
      title: entry.title || "",
      sourceChars: sourceDocument.sourceText.length
    }).catch(() => {});
    const generated = await generatePlanJson({
      structuredJsonModelService,
      entry,
      sourceDocument: planningSourceDocument,
      context
    });
    if (!generated.ok) {
      await audit.record("entry.presentation.ai_plan_failed", {
        actor: "PPT 内容规划",
        entryId: entry.id || "",
        reason: generated.error || "模型调用失败"
      }).catch(() => {});
      return Result.fail(generated.error || "AI PPT 规划失败");
    }
    let candidate = generated;
    let normalized = normalizeAiPresentationPlan(candidate.value, {
      entry,
      basisPlan,
      sourceDocument: planningSourceDocument,
      generatedAt: now()
    });
    if (!normalized.ok) {
      await audit.record("entry.presentation.ai_plan_repair_started", {
        actor: "PPT 内容规划",
        entryId: entry.id || "",
        reason: normalized.error
      }).catch(() => {});
      const repaired = await generatePlanJson({
        structuredJsonModelService,
        entry,
        sourceDocument: planningSourceDocument,
        context,
        operation: "entry_presentation_plan_repair",
        label: "VC 演示文稿证据修复",
        maxAttempts: 1,
        prompt: buildPresentationRepairPrompt(planningSourceDocument, candidate.value, normalized.error)
      });
      if (repaired.ok) {
        candidate = repaired;
        normalized = normalizeAiPresentationPlan(candidate.value, {
          entry,
          basisPlan,
          sourceDocument: planningSourceDocument,
          generatedAt: now()
        });
      }
    }
    if (!normalized.ok) {
      await audit.record("entry.presentation.ai_plan_failed", {
        actor: "PPT 内容规划",
        entryId: entry.id || "",
        reason: normalized.error
      }).catch(() => {});
      return normalized;
    }
    await audit.record("entry.presentation.ai_plan_completed", {
      actor: "PPT 内容规划",
      entryId: entry.id || "",
      model: candidate.model || "",
      slideCount: normalized.plan.slides.length,
      sourceChars: sourceDocument.sourceText.length,
      insightCount: planningSourceDocument.investmentInsights?.insightCount || 0,
      insightExtractionAvailable: insightResult.ok
    }).catch(() => {});
    return Result.ok({
      plan: normalized.plan,
      model: candidate.model || "",
      usage: candidate.usage || {},
      investmentInsightCount: planningSourceDocument.investmentInsights?.insightCount || 0,
      insightWarning: insightResult.ok ? "" : insightResult.error || "PPT 投资信息抽取不可用",
      generatedAt: now()
    });
  }

  return { createPlan };
}

function buildPresentationPlanPrompt(sourceDocument = {}) {
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const eventCount = sourceDocument.analyticsDataset?.events?.length || 0;
  const dealTarget = eventCount > 0
    ? `${Math.min(density.minimumDealSlides, eventCount)} 至 ${Math.min(density.maximumDealSlides, eventCount)} 页重点 deal`
    : "仅在输入存在明确代表交易时生成 deal，不得为凑页数重复公司";
  const outputShape = {
    centralTakeaway: "本周最值得投资人记住的一句话",
    slides: [
      {
        kind: "thesis|metrics|bullets|chart|table|deal",
        role: "market|trend|deal|implication|risk",
        layoutIntent: {
          family: "split|table-dominant|metric-strip|timeline|matrix|deal-focus",
          density: "sparse|normal|dense",
          emphasis: "title|data|comparison|conclusion",
          groupId: "market-signal|market-structure|deal-flow|investment-view|risk-review|content",
          continuation: false
        },
        kicker: "VC VIEW",
        title: "结论式标题",
        takeaway: "这页对投资判断意味着什么",
        evidenceSnippets: ["必须逐字复制自输入材料的证据片段"],
        evidenceRefs: ["输入中已有的 [S1]、[R1] 或 sourceId"],
        statement: "thesis 页使用",
        support: ["thesis 页支持点"],
        metrics: [{ label: "指标", value: "数值", detail: "解释" }],
        bullets: ["bullets 页使用"],
        chartType: "bar|column|doughnut|line",
        series: [{ name: "事件数", labels: ["赛道A"], values: [3] }],
        headers: ["表头"],
        rows: [["表格单元格"]],
        company: "deal 页公司名",
        round: "轮次",
        amount: "金额",
        thesis: "投资逻辑",
        highlights: ["亮点"],
        risks: ["风险"]
      }
    ]
  };
  return [
    "你是服务于专业 VC 投资人的演示文稿主编。只输出 JSON，不输出 Markdown、解释或思维过程。",
    "以下设计规范是页面取舍和叙事组织的权威方法，不是可见文案：",
    buildVcDesignPrompt(),
    `目标是把输入的“${sourceDocument.title || "当前行业"}”报告编辑成白底简洁的 VC 叙事页；系统会另行插入市场快照、区域/赛道/轮次图表和交易总览。`,
    "报告主题只能由输入标题和正文确定；禁止把医疗、AI 或其他行业示例带入不相关的报告。",
    "每页只表达一个判断，标题必须是可以直接说出口的结论，而不是原报告章节名。",
    `标题最多 ${density.maximumTitleVisualUnits} 个视觉单位（中文按 2、英文和数字按 1），优先控制在 20 至 22 个汉字内；标题不得换行，较长的限定信息放入 takeaway、statement 或正文。`,
    "thesis 页的 title 与 statement 必须分层表达，禁止重复同一句话。",
    "必须形成递进叙事：本周判断 → 市场数据 → 赛道变化 → 重点交易 → 投资启示 → 风险与反证条件。",
    `重点生成 ${density.minimumAiContentSlides} 至 ${density.targetMaximumAiContentSlides} 个判断页：至少 1 页 thesis、${dealTarget}、${density.minimumImplicationSlides} 至 ${density.targetImplicationSlides} 页 implication；数据核验、风险与反证统一收束为恰好 1 页 risk，不要逐家公司机械搬运。`,
    "每页必须设置 role。deal 页使用 deal；所有数据口径、核验项、风险与反证条件合并在同一张 risk 页；其余按 market、trend、implication 标注。",
    "layoutIntent 只能从给定枚举中选择版式意图；禁止输出坐标、字号、颜色、HTML、样式代码或可见文案。非法值会被系统自动降级。",
    "layoutIntent.groupId 只用于页面分组，不得承载公司名、数字、事实或标题；continuation 仅表示是否为同组延续页。",
    "输入中的 analyticsDataset 是系统确定性抽取的数据层，仅用于理解全局结构；不要复制生成同类 metrics/chart/table 页，避免与系统页重复。",
    "输入中的 investmentInsights 是先行抽取且已绑定证据的投资信息档案。优先覆盖其中的核心论点、驱动因素、因果机制、价值链、比较、投资含义、反向信号和核验问题，但不要把分类名写成可见标题。",
    "investmentInsights 中 kind=inference 的内容必须作为推断或投资启示表达，不能升级成事实；kind=context 只能作为行业背景；kind=question 用于证伪或核验条件。",
    "只有输入明确提供结构化数值时才能使用 chart；chart 的每个 values 数值必须原样存在于 evidenceSnippets。",
    "每个可见数字（标题、takeaway、bullet、metric、表格、交易页）必须原样存在于同一页 evidenceSnippets；禁止自行计算中位数、增速或比例。",
    "metrics 的每一项都必须由同一页 evidenceSnippets 直接支持；table 每行的公司、轮次和金额也必须由该页证据直接支持。",
    "所有非封面页都必须提供至少一个 evidenceSnippets，且每个片段必须从输入材料逐字复制，不得改写。",
    "禁止发明融资金额、轮次、投资方、公司定位、风险、市场数据或来源编号。无法证实时删除该结论。",
    `单页最多 ${density.maximumBullets} 条 bullet，每条不超过 ${density.maximumBulletChars} 个汉字；表格最多 ${density.maximumTableColumns} 列、${density.maximumTableRows} 行；metrics 最多 ${density.maximumMetrics} 个。`,
    "不要生成封面和来源页，系统会确定性追加。",
    "输出 JSON 结构如下：",
    JSON.stringify(outputShape),
    "允许引用的来源标识：",
    JSON.stringify({
      citationCodes: sourceDocument.references?.citationCodes || [],
      sourceIds: sourceDocument.references?.sourceIds || []
    }),
    "系统确定性分析数据（含事实 ID 与来源片段）：",
    JSON.stringify(sourceDocument.analyticsDataset || {}),
    "带证据的投资信息档案：",
    JSON.stringify(sourceDocument.investmentInsights || {}),
    "输入材料开始：",
    sourceDocument.sourceText,
    "输入材料结束。"
  ].join("\n\n");
}

function buildPresentationRepairPrompt(sourceDocument = {}, candidate = {}, reason = "") {
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  return [
    "你是 VC 演示文稿的事实修复编辑。只输出修复后的 JSON，不输出 Markdown 或解释。",
    `当前规划未通过质量门：${reason || "证据不足"}。`,
    `保留有证据的结论，删除或改写没有逐页证据的内容，输出 ${density.minimumAiContentSlides} 至 ${density.targetMaximumAiContentSlides} 个判断页。`,
    `每页 title 最多 ${density.maximumTitleVisualUnits} 个视觉单位（中文按 2、英文和数字按 1），必须保持单行；超长限定信息移入 takeaway、statement 或正文。`,
    "thesis 页的 title 与 statement 不得重复。",
    "每页 evidenceSnippets 必须从输入材料逐字复制；不得包含 Markdown 链接 URL。",
    "每个可见数字必须原样出现在同一页 evidenceSnippets 中；禁止计算中位数、增速、占比或组合不同证据推导新数字。",
    "metrics 每个指标、table 每行交易、deal 页金额与数字亮点都要由本页 evidenceSnippets 直接覆盖。",
    "如果某条趋势或风险缺少直接证据就删除；不要为了凑页数创造结论。",
    `优先只使用 thesis、bullets、deal；每页设置 market、trend、deal、implication、risk 之一作为 role；保留 ${density.minimumImplicationSlides} 至 ${density.targetImplicationSlides} 页有证据支持的 implication，并把全部数据核验、风险与反证合并成 1 页 risk；不要生成封面和来源页。`,
    "layoutIntent 只保留 family、density、emphasis、groupId、continuation 五个枚举字段；删除坐标、颜色、字号、HTML 和任何可见文案。",
    "待修复规划：",
    JSON.stringify(candidate),
    "权威输入材料：",
    sourceDocument.sourceText,
    "系统确定性分析数据：",
    JSON.stringify(sourceDocument.analyticsDataset || {}),
    "带证据的投资信息档案：",
    JSON.stringify(sourceDocument.investmentInsights || {})
  ].join("\n\n");
}

function generatePlanJson({
  structuredJsonModelService,
  entry,
  sourceDocument,
  context,
  operation = "entry_presentation_plan",
  label = "VC 演示文稿结构化规划",
  maxAttempts = 2,
  prompt = buildPresentationPlanPrompt(sourceDocument)
}) {
  return structuredJsonModelService.generateJson({
    label,
    operation,
    checkpointVersion: "entry-presentation-plan-v1",
    prompt,
    timeoutMs: 120_000,
    maxTokens: 10_000,
    maxAttempts,
    temperature: 0,
    usageType: "PPT 生成",
    auditMeta: {
      entryId: entry.id || "",
      title: String(entry.title || "").slice(0, 240),
      sourceChars: sourceDocument.sourceText.length
    }
  }, context);
}

function isAiPresentationCandidate(entry = {}) {
  return entry.renderMode === "markdown" && ["行业", "速递"].includes(String(entry.type || ""));
}

module.exports = {
  buildPresentationPlanPrompt,
  buildPresentationRepairPrompt,
  createEntryPresentationAiPlanService,
  isAiPresentationCandidate
};
