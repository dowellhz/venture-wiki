"use strict";
const {
  normalizeReportForStorage
} = require("../shared/markdown-report-normalization-service.js");
const {
  normalizeDocumentText,
  singleLine,
  clipDocumentText,
  hashDocumentValue,
  nowIso
} = require("../shared/document-analysis-utils.js");
const { selectProspectusEvidencePages } = require("./prospectus-evidence-selector.js");
const {
  PROSPECTUS_ANALYSIS_SECTIONS,
  REQUIRED_DUE_DILIGENCE_SUBSECTIONS
} = require("./prospectus-report-contract.js");
const { sanitizeProspectusAiHypothesisAppendix } = require("./prospectus-ai-hypothesis-service.js");
const { formatPlaybooksForPrompt } = require("./prospectus-industry-playbook-service.js");
const {
  formatProspectusExternalEvidencePolicy
} = require("./prospectus-external-evidence-policy-service.js");
const {
  buildPublicPages,
  formatExternalSources
} = require("./prospectus-external-source-format-service.js");
const {
  reconcileProspectusCitations
} = require("./prospectus-citation-integrity-service.js");
const {
  formatProspectusReportPolicy,
  formatProspectusGenerationAcceptanceChecklist
} = require("./prospectus-report-policy.js");
const {
  removeProspectusMetadataPreamble,
  removeProspectusPendingReferenceSections
} = require("./prospectus-report-remediation-service.js");
const { formatProspectusStanceRequirement } = require("./prospectus-stance-policy.js");
const { getProspectusMarketDescriptor } = require("./prospectus-market-service.js");
const {
  normalizeProspectusMetadata,
  buildProspectusSummary
} = require("./prospectus-report-metadata-service.js");

function buildProspectusResearchPlanPrompt({ metadata = {}, parsedProspectus = {}, userFocus = "" } = {}) {
  const evidencePages = selectProspectusEvidencePages(parsedProspectus.pages || [], { maxPages: 20, maxCharsPerPage: 1400 });
  const market = getProspectusMarketDescriptor(metadata);
  return [
    "你是 IPO 招股书补证研究规划器。只输出 JSON，不生成最终报告。",
    "根据招股书材料判断行业剧本，提取可能改变投资结论的重大主张，并为每个报告栏目规划外部补充、支持或反向核验。",
    "研究计划必须遵守后续报告使用的同一套事实政策，不能把待核验问题包装成公司主张：",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    "输出字段：sectorKey、sectorRationale、materialClaims、gaps、queries。",
    "materialClaims 每项字段为 id、category、statement、prospectusPages、prospectusQuote、importance、verificationGoal。",
    "prospectusQuote 必须是 prospectusPages 中某一页可逐字找到的连续原文；没有逐字原文的内容只能放入 gaps 或 queries，不得写成 materialClaims。",
    "queries 每项字段为 id、coverageKey、lane、section、artifactType、sourceScope、claimIds、query、rationale、priority；coverageKey 必须覆盖 company_history、management_team、product_business、commercial_quality、industry_market、competition、technology_paper、technology_benchmark、technology_ip、financial_cash、ownership_valuation、ipo_structure、risk_governance、outlook_updates，sourceScope 只能是 entity 或 industry。",
    "最多 14 条查询。优先论文原文、独立测评、专利、开源项目、官网历程、客户案例、监管资料、行业研究和可比交易；每条查询必须服务于具体报告栏目或重大主张。",
    "不要把招股书转述文章当成独立确认来源。",
    "行业剧本只能从下列 key 选择：",
    JSON.stringify(formatPlaybooksForPrompt(), null, 2),
    "",
    `公司：${metadata.companyName || "待识别"}`,
    `市场：${market.venueLabel}；文件版本：${metadata.documentVersion || "待核验"}`,
    userFocus ? `用户关注：${singleLine(userFocus)}` : "",
    "招股书页码证据（materialClaims 的 prospectusQuote 只能逐字复制这里的内容）：",
    evidencePages.length
      ? evidencePages.map((page) => `Page ${page.page}\n${page.text}`).join("\n\n---\n\n")
      : clipDocumentText(parsedProspectus.textPreview || parsedProspectus.text || "", 9000)
  ].filter(Boolean).join("\n");
}

function buildProspectusAnalysisPrompt({
  metadata = {},
  parsedProspectus = {},
  researchPlan = {},
  researchDossier = {},
  externalSources = [],
  userFocus = ""
} = {}) {
  const market = getProspectusMarketDescriptor(metadata);
  const evidencePages = selectProspectusEvidencePages(parsedProspectus.pages || [], {
    maxPages: 18,
    maxCharsPerPage: 2200,
    preferredPageNumbers: collectGroundedEvidencePages(researchPlan, researchDossier)
  });
  return [
    `请对「${metadata.companyName || "该公司"}」的${market.ipoLabel}招股书做一份结论明确但措辞严谨、证据可核验的中文基本面深度分析。`,
    "输出必须是 Markdown，只包含报告正文，不输出过程说明。",
    "以下事实与写作政策是初稿生成的硬约束，必须直接遵守；不得等待后续审核修正：",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    "",
    "生成前验收契约（输出前逐项自检，任何一项不满足都必须在本次成稿中修正）：",
    formatProspectusGenerationAcceptanceChecklist({
      sections: PROSPECTUS_ANALYSIS_SECTIONS,
      dueDiligenceSubsections: REQUIRED_DUE_DILIGENCE_SUBSECTIONS
    }),
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...PROSPECTUS_ANALYSIS_SECTIONS.map((section) => `# ${section}`),
    "# 参考来源",
    "",
    "结论要求：",
    "- 在「30秒结论」明确写出：基本面判断、核心矛盾、判断置信度、估值前提、三条核心逻辑、三个关键风险或待核验事项。不得为了凑足红旗而制造负面断言。",
    `- ${formatProspectusStanceRequirement()}文件未披露发行价时，估值结论必须写待发行条款确认；不得仅因缺少外部补证或尚未披露定价选择回避。`,
    "- 不允许用『既有机会也有风险』『长期向好但短期承压』这类空泛平衡句代替裁决；必须说明哪一侧证据更强，但不得使用立即、必然、彻底等超出证据的绝对措辞。",
    "- 报告必须出现『反向证据』和『观点失效条件』，主动说明什么事实会推翻当前结论。",
    "",
    "证据要求：",
    "- 明确标注『招股书事实』『外部资料』『系统判断』，禁止把公司披露、外部转述和系统推断混为一谈。",
    "- 招股书硬事实和财务数字必须尽量带 Page N 页码；至少引用 6 个不同页码。",
    "- 外部事实使用 [Wn] 就近引用，并在参考来源统一列出 URL；发布日期有披露时应保留，没有日期不妨碍低风险内容带归因进入正文。同一新闻稿的多次转述只算一个来源。",
    "- 招股书与外部资料冲突时并列展示，不得静默选择其一。",
    `- 公司主体已经锁定为「${metadata.companyName || "待识别"}」；可用别名仅限：${(metadata.companyAliases || []).join("、") || "无"}。不得把名称相近的公司资料归入本公司。`,
    "- 本轮外部补证已经完成；外部事实和参考来源只能使用下方 W 清单，不得自行新增未列入清单的外部 URL。外部来源为零时，写明未获得独立补证并降低置信度，不得把缺证当成负面事实。",
    "- 招股书中的匿名客户、供应商必须保持匿名；只有结构化尽调档案 anonymousEntityMappings 中 status=verified，且同一证据同时匹配年度、排名、占比、上市状态和业务描述时才可实名。不存在这种 verified 映射时，即使媒体猜测或股东名称相似也必须保持匿名。",
    "- 申请版本未披露发行价、募资额、基石投资者或最终股本时必须明确写『尚未披露』，不得推测为确定事实。",
    "- 结构化档案 claims 中 claimType=research_question、status=not_found 或没有有效 evidenceIds 的内容，只能写为待核验问题；该限制不适用于 externalInsights。externalInsights 中 canUseInBody=true 的新增内容必须尽量用于补充招股书缺失栏目，disclosureMode=attributed 时按 attribution 明确归因。",
    "",
    "分析要求：",
    "- 重点审查收入增长质量、毛利结构、调整后利润、经营现金流、应收、存货、预付款、客户和供应商集中度、关联交易、债务及回购义务；赎回负债必须同时说明触发、终止和恢复条款。",
    "- 区分原创技术壁垒、工程交付经验、开源组件集成和标准化软件收入，不得仅凭公司口径认定技术壁垒成立。",
    "- 只有募资用途、现金流、优先权触发条款或老股出售安排形成完整证据链时，才判断 IPO 更接近增长融资、流动性缓解或老股东退出；证据不足时明确写动机待发行条款确认。",
    "- 在『产品、业务模式与收入结构』下必须包含二级标题『产品与收入映射』，逐项说明产品、组件、自研/开源/采购边界、收入关系和客户证明。",
    "- 在『公司定位、发展历程与管理团队』下必须包含二级标题『公司发展历程』，按时间列出设立、产品、组织、融资、商业化和上市里程碑；事件必须有真实 Page N 或给定外部 evidence id，证据不足直接标记待核验。",
    "- 在『行业格局、竞争地位与市场空间』下必须包含二级标题『所在行业研究』，覆盖行业定义、产业链、市场规模与增速、增长驱动、竞争格局、公司行业位置和行业风险，并区分招股书披露与独立外部证据。",
    "- 在『技术、知识产权与可复制壁垒』下必须包含二级标题『技术证据矩阵』；逐项区分直接产品证据、使能技术、团队能力和弱相关材料。",
    "- 在『行业格局、竞争地位与市场空间』下必须包含二级标题『同行与替代方案矩阵』，区分直接同行、替代技术和客户自建。",
    "- 在『股权结构、历史融资与上市前估值』下必须包含二级标题『Bear/Base/Bull 估值情景』；没有可靠可比倍数时用定性情景和触发条件，不得硬填倍数。给出数字时必须展示收入×倍数=隐含估值及亿元换算。",
    "- 在『未来展望、催化剂与待核验事项』下必须包含二级标题『证据缺口与待核验』；不得把 not_found 改写为事实不存在。",
    "- 如有证据不足但值得保留的产品路线、技术架构、市场扩张或商业化推演，只能在『参考来源』之前增加可选一级章节『AI 推演与待验证假设』。每项使用二级标题『假设 H1：…』，并依次写明『AI 猜测（非事实）』『推演依据』『置信度：低/中低/中』『验证方式』。该附录不得反向支撑30秒结论或正文事实。",
    "- AI 推演附录禁止猜测实名人物履历或关系、匿名客户/供应商身份、精确财务与估值数字、关联关系、违法违规、治理缺陷及其他未披露负面事实；没有合适假设时不要生成该附录。",
    "- 总长度建议 6000-10000 个中文字符；优先输出高密度结论，避免复述整本招股书。",
    userFocus ? `- 用户特别关注：${singleLine(userFocus)}` : "",
    "",
    "文件元数据：",
    JSON.stringify(normalizeProspectusMetadata(metadata), null, 2),
    "",
    "外部补证规划：",
    JSON.stringify(researchPlan || {}, null, 2),
    "",
    "结构化尽调档案（这是报告的证据边界，不得擅自提高证据等级）：",
    JSON.stringify(researchDossier || {}, null, 2),
    "",
    "外部补证材料：",
    formatExternalSources(externalSources),
    "",
    "招股书结构索引：",
    JSON.stringify(parsedProspectus.documentMap || {}, null, 2),
    "",
    "招股书页码证据：",
    evidencePages.map((page) => `Page ${page.page} [${page.evidenceGroup || "evidence"}]\n${page.text}`).join("\n\n---\n\n")
  ].filter(Boolean).join("\n");
}

function collectGroundedEvidencePages(researchPlan = {}, researchDossier = {}) {
  const pages = new Set();
  const add = (value) => {
    const page = Number(value);
    if (Number.isInteger(page) && page > 0) pages.add(page);
  };
  for (const claim of [...(researchPlan.materialClaims || []), ...(researchDossier.claims || [])]) {
    for (const page of claim?.prospectusPages || []) add(page);
    add(claim?.grounding?.page);
  }
  for (const evidence of researchDossier.evidence || []) add(evidence?.prospectusPage);
  for (const milestone of researchDossier.companyTimeline || []) add(milestone?.prospectusPage);
  for (const finding of researchDossier.industryResearch || []) add(finding?.prospectusPage);
  return [...pages];
}

function buildProspectusRepairPrompt({ metadata = {}, parsedProspectus = {}, draftReport = "", quality = {}, externalSources = [], researchDossier = {} } = {}) {
  const evidencePages = selectProspectusEvidencePages(parsedProspectus.pages || [], { maxPages: 24, maxCharsPerPage: 2200 });
  const repairFindings = [...(quality.factAudit?.blockingFindings || []), ...(quality.repairFindings || [])];
  const market = getProspectusMarketDescriptor(metadata);
  return [
    `请修复「${metadata.companyName || "该公司"}」${market.ipoLabel}招股书解读，使其通过固定结构和证据质量要求。`,
    "修复编辑必须完整遵守以下与初稿生成相同的事实政策：",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    formatProspectusStanceRequirement(),
    "返回 JSON 对象，唯一字段 edits 是最小编辑数组；不要返回完整报告。每项格式为 {code, match, replacement}。",
    "code 必须逐项对应 blockingFindings.code；优先直接使用 finding.reportMatch 作为 match；否则 match 必须从待修复报告逐字复制一段连续原文（保留 Markdown）。replacement 是替换后的正文，删除时为空字符串。",
    "每个 blocking finding 至少给出一个可执行编辑；只改 finding 指向的断言，不重排章节、不改无关内容、不输出解释。系统会机械校验 match 是否真实存在并确认每个 code 已落地。",
    `当前质量问题：${quality.reason || "未知"}`,
    repairFindings.length ? `必须修复的结构化发现：\n${JSON.stringify(repairFindings, null, 2)}` : "",
    "必须逐项执行全部 blockingFindings 的 requiredCorrection；返回前逐项自检，不能只修第一项。要求删除的断言必须从全文删除，不能改成『可能』『据推测』后继续保留。",
    "匿名客户或供应商只有在结构化档案 anonymousEntityMappings 中 status=verified 且五项匹配维度全为 true 时才可实名；否则必须恢复为客户A/B或供应商A/B等匿名标签，并删除基于错误实名映射推导的关联交易结论。",
    formatAnonymousEntityRepairRules(researchDossier),
    "不得为了补页码而猜页码；证据不足时删除硬断言或改为明确的待核验说明。不要编造招股书未披露的发行条款。",
    "估值情景修复必须直接使用结构化尽调档案 valuationScenarios 及 financial/valuation claims；不得保留收入、倍数或估值为『-』的 Bear/Base/Bull 空表。",
    "",
    "文件元数据：",
    JSON.stringify(normalizeProspectusMetadata(metadata), null, 2),
    "外部来源：",
    formatExternalSources(externalSources),
    "结构化尽调档案：",
    JSON.stringify(researchDossier || {}, null, 2),
    "招股书证据：",
    evidencePages.map((page) => `Page ${page.page}\n${page.text}`).join("\n\n---\n\n"),
    "待修复报告：",
    clipDocumentText(draftReport, 22000)
  ].join("\n\n");
}

function formatAnonymousEntityRepairRules(researchDossier = {}) {
  const blocked = (researchDossier.anonymousEntityMappings || [])
    .filter((item) => item?.status !== "verified")
    .map((item) => ({
      anonymousLabel: singleLine(item?.anonymousLabel),
      resolvedName: singleLine(item?.resolvedName)
    }))
    .filter((item) => item.anonymousLabel || item.resolvedName);
  if (!blocked.length) return "";
  const labels = blocked.map((item) => item.anonymousLabel).filter(Boolean);
  const candidates = blocked
    .filter((item) => item.resolvedName)
    .map((item) => `${item.anonymousLabel || "匿名主体"}≠${item.resolvedName}（候选未核验）`);
  return [
    `匿名主体硬约束：${labels.join("、") || "下列匿名主体"} 均未通过实名核验。`,
    candidates.length ? `禁止采用的候选映射：${candidates.join("；")}。` : "",
    "全文不得把这些标签与任何具体公司、股东、客户、供应商或个人建立身份、关联或交易关系；只能保留匿名标签和招股书原始描述。"
  ].filter(Boolean).join("");
}

function normalizeProspectusAnalysisHeadings(markdown = "") {
  const aliases = [
    ["30秒结论", /^(?:第?[一1]章?[、.：:\s-]*)?(?:核心结论|30\s*秒结论|投资结论)$/u],
    ["公司定位、发展历程与管理团队", /公司定位.*(?:发展历程|管理团队)/u],
    ["产品、业务模式与收入结构", /产品.*业务模式.*收入结构/u],
    ["客户、供应商与商业质量", /客户.*供应商.*商业质量/u],
    ["行业格局、竞争地位与市场空间", /行业格局.*竞争地位.*市场空间/u],
    ["技术、知识产权与可复制壁垒", /技术.*知识产权.*(?:可复制)?壁垒/u],
    ["财务表现与盈利质量", /财务表现.*盈利质量/u],
    ["现金流、营运资本与债务", /现金流.*营运资本.*债务/u],
    ["股权结构、历史融资与上市前估值", /股权结构.*历史融资.*上市前估值/u],
    ["IPO安排、募资用途与上市架构", /IPO.*募资用途.*上市架构/iu],
    ["风险、关联交易与治理问题", /风险.*关联交易.*治理问题/u],
    ["未来展望、催化剂与待核验事项", /未来展望.*催化剂.*待核验/u],
    ["参考来源", /^(?:参考来源|资料来源|引用来源)$/u]
  ];
  return normalizeDocumentText(markdown).split("\n").map((line) => {
    const match = line.trim().match(/^#{1,6}\s*(?:(?:第?\d+|第?[一二三四五六七八九十]+)章[、.：:\s-]*|\d+[、.：:\s-]+)?(.+?)\s*$/u);
    if (!match) return line;
    const value = match[1].replace(/[：:]$/u, "").trim();
    const canonical = aliases.find(([, pattern]) => pattern.test(value))?.[0];
    return canonical ? `# ${canonical}` : line;
  }).join("\n");
}

function repairProspectusReferences(markdown, source = {}, externalSources = []) {
  const cleaned = removeProspectusPendingReferenceSections(normalizeProspectusAnalysisHeadings(markdown));
  const sanitized = sanitizeProspectusAiHypothesisAppendix(cleaned);
  return reconcileProspectusCitations(sanitized.report, source, externalSources).report;
}

function normalizeProspectusAnalysisReport(markdown, metadata = {}, source = {}, externalSources = []) {
  const body = removeProspectusMetadataPreamble(markdown);
  const text = normalizeReportForStorage(repairProspectusReferences(body, source, externalSources), { selectFinalBody: false }).trim();
  const market = getProspectusMarketDescriptor(metadata);
  const header = [
    "> 类型：招股书解读",
    metadata.companyName ? `> 公司：${metadata.companyName}` : "",
    `> 市场：${market.venueLabel}`,
    metadata.documentVersion ? `> 文件版本：${metadata.documentVersion}` : "",
    metadata.filingDate ? `> 递表/文件日期：${metadata.filingDate}` : "",
    metadata.analysisAsOf ? `> 资料截止：${metadata.analysisAsOf}` : "",
    metadata.pageCount ? `> 招股书页数：${metadata.pageCount}` : "",
    source.originalUrl || source.resolvedUrl ? `> 原始文件：${source.resolvedUrl || source.originalUrl}` : ""
  ].filter(Boolean);
  return `${header.join("\n")}\n\n${text}`.trim();
}

function buildProspectusAnalysisDraft({ prospectus = {}, source = {}, parsed = {}, analysisMarkdown = "", externalSources = [], researchPlan = {}, researchDossier = {}, factAudit = null, quality = {}, reviewDisposition = {}, qualityMetrics = {}, generation = {}, now, sourceId = "" } = {}) {
  const metadata = normalizeProspectusMetadata(parsed.metadata || prospectus.data?.metadata || {});
  const market = getProspectusMarketDescriptor(metadata);
  const timestamp = nowIso(now);
  const title = `${metadata.companyName || prospectus.companyName || "未命名公司"}${market.ipoLabel} 招股书解读`;
  const finalEntryCandidateId = prospectus.finalEntryId || hashDocumentValue(`${prospectus.id}:${title}`, "prospectus_analysis");
  const draftId = prospectus.data?.draftId || hashDocumentValue(prospectus.id || title, "draft_prospectus");
  const report = normalizeProspectusAnalysisReport(analysisMarkdown, metadata, source, externalSources);
  return {
    id: draftId,
    title,
    name: title,
    type: "行业",
    status: "草稿",
    renderMode: "markdown",
    companyIntro: report,
    summary: buildProspectusSummary(report, metadata, quality),
    sourceType: "Open Deep Research",
    channel: "招股书解读",
    path: `open-deep-research://industry/prospectus_analysis/${encodeURIComponent(metadata.companyName || prospectus.id || title)}`,
    originalPath: source.originalUrl || source.resolvedUrl || source.pdfRef || "",
    sourceIds: sourceId ? [sourceId] : [],
    researchTemplate: "prospectus_analysis",
    industryReportId: `industry_report_${finalEntryCandidateId}`,
    publicPages: buildPublicPages(source, externalSources),
    tags: ["行业", market.ipoLabel, "招股书解读", "Open Deep Research", "AI 草稿", reviewDisposition.approvalBlocked ? "发布阻断" : ""].filter(Boolean),
    confidence: quality.stance ? `基本面判断：${quality.stance}` : "招股书解读草稿",
    syncedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    researchPlan: {
      engine: "local_open_deep_research",
      template: "prospectus_analysis",
      templateLabel: "招股书解读",
      qualityProfile: "prospectus_publish",
      renderMode: "markdown",
      prospectusId: prospectus.id || "",
      companyEntryId: prospectus.companyEntryId || "",
      sections: PROSPECTUS_ANALYSIS_SECTIONS,
      quality,
      reviewDisposition,
      qualityMetrics,
      researchPlan,
      researchDossier,
      factAudit,
      generation,
      metadata,
      draftId,
      finalEntryCandidateId
    },
    sections: {},
    data: {
      contentType: "prospectus_analysis",
      reportQualityProfile: "prospectus_publish",
      prospectusId: prospectus.id || "",
      companyEntryId: prospectus.companyEntryId || "",
      metadata,
      researchDossier,
      factAudit,
      generation,
      reviewDisposition,
      qualityMetrics,
      draftId,
      finalEntryCandidateId
    }
  };
}
function buildProspectusSourceRecord({ prospectus = {}, source = {}, parsed = {}, analysisMarkdown = "", externalSources = [], researchDossier = {}, factAudit = null, now, id } = {}) {
  const sourceId = prospectus.id
    ? hashDocumentValue(`${prospectus.id}:${analysisMarkdown}`, "source_prospectus")
    : id("source");
  const metadata = normalizeProspectusMetadata(parsed.metadata || {});
  const market = getProspectusMarketDescriptor(metadata);
  const parsedText = [
    "招股书元数据：",
    JSON.stringify(metadata, null, 2),
    "",
    "解析质量：",
    JSON.stringify(parsed.extractionQuality || {}, null, 2),
    "",
    "招股书正文：",
    normalizeDocumentText(parsed.text),
    "",
    "外部补证：",
    formatExternalSources(externalSources),
    "",
    "结构化尽调档案：",
    JSON.stringify(researchDossier || {}, null, 2),
    "",
    "事实审计：",
    JSON.stringify(factAudit || {}, null, 2),
    "",
    "招股书解读：",
    normalizeDocumentText(analysisMarkdown)
  ].join("\n").trim();
  return {
    id: sourceId,
    title: `${metadata.companyName || prospectus.companyName || "公司"}${market.marketLabel}招股书`,
    type: "Open Deep Research",
    sourceType: "Open Deep Research",
    channel: "招股书解读",
    uploader: prospectus.data?.submitter || "",
    path: source.resolvedUrl || source.originalUrl || source.pdfRef || "",
    originalPath: source.originalUrl || "",
    parsedText,
    text: parsedText,
    publicPages: buildPublicPages(source, externalSources).map((page) => ({ ...page, rawText: page.rawText || "" })),
    verified: "招股书解读来源",
    usedBy: [],
    data: {
      contentType: "prospectus_analysis",
      prospectusId: prospectus.id || "",
      companyEntryId: prospectus.companyEntryId || "",
      pdfRef: source.pdfRef || source.stagedPath || "",
      pageCount: parsed.pageCount || parsed.pages?.length || null,
      extractionQuality: parsed.extractionQuality || {},
      researchDossier,
      factAudit,
      metadata
    },
    createdAt: nowIso(now),
    updatedAt: nowIso(now)
  };
}

function buildProspectusPipelineItem({ draft = {}, prospectus = {}, now, id } = {}) {
  const reviewDisposition = draft.researchPlan?.reviewDisposition || draft.data?.reviewDisposition || {};
  return {
    id: prospectus.id && draft.id
      ? hashDocumentValue(`${prospectus.id}:${draft.id}`, "pipe_prospectus")
      : id("pipe"),
    title: draft.title || `${prospectus.companyName || "公司"}招股书解读`,
    channel: "招股书解读",
    status: "待审核",
    stepsDone: 6,
    totalSteps: 6,
    draftId: draft.id || "",
    prospectusId: prospectus.id || "",
    reviewStatus: reviewDisposition.status || "ready",
    approvalBlocked: Boolean(reviewDisposition.approvalBlocked),
    reviewReason: reviewDisposition.reason || "",
    createdAt: nowIso(now),
    updatedAt: nowIso(now)
  };
}

module.exports = {
  buildProspectusResearchPlanPrompt,
  buildProspectusAnalysisPrompt,
  buildProspectusRepairPrompt,
  normalizeProspectusAnalysisHeadings,
  repairProspectusReferences,
  normalizeProspectusAnalysisReport,
  buildProspectusAnalysisDraft,
  buildProspectusSourceRecord,
  buildProspectusPipelineItem,
  formatExternalSources,
  collectGroundedEvidencePages
};
