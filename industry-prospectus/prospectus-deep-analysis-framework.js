"use strict";

const { clipDocumentText, singleLine } = require("../shared/document-analysis-utils.js");
const { selectProspectusEvidencePages } = require("./prospectus-evidence-selector.js");
const {
  PROSPECTUS_ANALYSIS_SECTIONS,
  REQUIRED_DUE_DILIGENCE_SUBSECTIONS
} = require("./prospectus-report-contract.js");
const {
  formatProspectusGenerationAcceptanceChecklist,
  formatProspectusReportPolicy
} = require("./prospectus-report-policy.js");
const {
  buildProspectusValuationContext,
  collectProspectusValuationPages
} = require("./prospectus-valuation-context-service.js");
const { formatProspectusValuationScenarioContract } = require("./prospectus-valuation-scenario-policy.js");
const {
  formatProspectusExternalEvidencePolicy
} = require("./prospectus-external-evidence-policy-service.js");

const DEEP_ANALYSIS_MODULES = Object.freeze([
  {
    key: "business_quality",
    label: "公司、产品与商业质量",
    sections: ["公司定位、发展历程与管理团队", "产品、业务模式与收入结构", "客户、供应商与商业质量"],
    categories: ["product", "business", "customer", "customers", "supplier"],
    groupKeys: ["overview", "business", "customers"],
    maxPages: 24,
    minChars: 2600,
    coverageOffsetRatio: 0
  },
  {
    key: "technology_market",
    label: "行业、产品技术与壁垒",
    sections: ["行业格局、竞争地位与市场空间", "技术、知识产权与可复制壁垒"],
    categories: ["technology", "competition", "industry"],
    groupKeys: ["industry", "technology", "business"],
    maxPages: 22,
    minChars: 2400,
    coverageOffsetRatio: 0.25
  },
  {
    key: "financial_quality",
    label: "财务质量与现金流",
    sections: ["财务表现与盈利质量", "现金流、营运资本与债务"],
    categories: ["financial", "finance", "cash_flow", "debt"],
    groupKeys: ["financials", "customers", "ownership"],
    maxPages: 26,
    minChars: 2600,
    coverageOffsetRatio: 0.5
  },
  {
    key: "capital_risk_outlook",
    label: "股权、估值、IPO、治理与展望",
    sections: ["股权结构、历史融资与上市前估值", "IPO安排、募资用途与上市架构", "风险、关联交易与治理问题", "未来展望、催化剂与待核验事项"],
    categories: ["valuation", "financial", "finance", "cash_flow", "debt", "governance", "ownership", "ipo", "risk", "outlook"],
    groupKeys: ["ownership", "ipo", "risks", "financials"],
    maxPages: 24,
    minChars: 3000,
    coverageOffsetRatio: 0.75
  }
]);

function buildProspectusDeepAnalysisModules(input = {}) {
  return DEEP_ANALYSIS_MODULES.map((definition) => {
    const preferredPageNumbers = Array.from(new Set([
      ...collectModulePreferredPages(input.researchPlan, input.researchDossier, definition.categories),
      ...(definition.key === "capital_risk_outlook"
        ? collectProspectusValuationPages(input.researchPlan, input.researchDossier)
        : [])
    ]));
    const pages = selectProspectusEvidencePages(input.parsedProspectus?.pages || [], {
      maxPages: definition.maxPages,
      maxCharsPerPage: 2400,
      preferredPageNumbers,
      groupKeys: definition.groupKeys,
      frontPageLimit: definition.key === "business_quality" ? 2 : 0,
      appendixPageLimit: definition.key === "capital_risk_outlook" ? 2 : 0,
      coverageStartIndex: Math.floor((input.parsedProspectus?.pages?.length || 0) * definition.coverageOffsetRatio)
    });
    return {
      ...definition,
      pageNumbers: pages.map((page) => page.page),
      prompt: buildProspectusModulePrompt({ ...input, definition, pages })
    };
  });
}

function buildProspectusModulePrompt({
  metadata = {},
  researchPlan = {},
  researchDossier = {},
  externalSources = [],
  userFocus = "",
  definition,
  pages = []
} = {}) {
  const valuationContext = definition.key === "capital_risk_outlook"
    ? buildProspectusValuationContext({ researchPlan, researchDossier })
    : null;
  return [
    `你负责 IPO 深度分析的「${definition.label}」模块。只分析本模块，不输出全篇结论或参考来源章节。`,
    `必须完整覆盖这些栏目：${definition.sections.join("、")}。最终按调用方给出的 JSON 栏目契约返回，不得自行增删或合并栏目。`,
    `模块正文不得少于 ${definition.minChars} 个中文字符；优先保留表格、计算过程、证据冲突、反向证据和待核验缺口，不得用空泛复述补长度。`,
    "所有招股书硬事实就近标注真实 Page N；区分招股书事实、外部资料与系统判断。不得添加材料中不存在的 URL。",
    formatProspectusExternalEvidencePolicy(),
    "必须优先使用本模块 externalInsights 中 novelty=supplement 或 post_filing 的内容扩充招股书未覆盖部分。canUseInBody=true 即可进入正文；canSupportConclusion=false 时只需按 attribution 带归因表述，不得删除。",
    definition.key === "business_quality" ? "公司发展历程必须按时间列出设立、产品、组织、融资、商业化和上市里程碑；可使用逐页招股书证据或结构化档案中的外部 evidence id，二者都没有时不得补写。" : "",
    definition.key === "technology_market" ? "所在行业研究必须覆盖行业定义、产业链、市场规模与增速、增长驱动、竞争格局、公司行业位置和行业风险；明确区分招股书口径与独立外部证据。" : "",
    "产品与技术必须说明产品组件、自研/开源/采购边界、收入映射、客户证明、独立测评及不能证明的部分。财务数字必须核对期间、单位、余额/增量并展示关键计算。",
    "结构化档案 facts 是已逐字落页并完成单位归一化的权威事实账本。涉及相同 predicate、period 和 scope 时必须优先使用 facts，不得用模块文字或自行计算覆盖；factLedger.relations=conflicted 时只能标记冲突并停止下结论。",
    "外部材料不足时写清已检索范围、缺失证据及其对置信度的影响；不得把未找到改写为不存在或负面事实。",
    valuationContext ? "Bear/Base/Bull 估值情景生成契约：" : "",
    valuationContext ? formatProspectusValuationScenarioContract() : "",
    valuationContext ? "结构化估值输入（必须直接消费，不得退化为空表）：" : "",
    valuationContext ? JSON.stringify(valuationContext, null, 2) : "",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    userFocus ? `用户关注：${singleLine(userFocus)}` : "",
    "公司与文件元数据：",
    JSON.stringify(metadata, null, 2),
    "本模块相关研究档案：",
    JSON.stringify(selectModuleDossier(researchDossier, definition.categories), null, 2),
    "本模块可用外部资料：",
    formatModuleSources(externalSources, definition.categories),
    "本模块招股书页码证据：",
    pages.map((page) => `Page ${page.page} [${page.evidenceGroup}]\n${page.text}`).join("\n\n---\n\n"),
    "研究计划中的证据缺口：",
    JSON.stringify(researchPlan.gaps || [], null, 2)
  ].filter(Boolean).join("\n\n");
}

function buildProspectusDeepSynthesisPrompt({
  metadata = {},
  researchPlan = {},
  researchDossier = {},
  moduleReports = [],
  externalSources = [],
  userFocus = ""
} = {}) {
  const valuationContext = buildProspectusValuationContext({ researchPlan, researchDossier, moduleReports });
  return [
    `请把四份模块研究稿综合为「${metadata.companyName || "该公司"}」IPO 基本面深度分析。`,
    "输出 Markdown 正文。目标长度 15000-25000 个中文字符，不得把模块压缩成摘要。",
    "必须保留模块中的关键表格、计算过程、页码证据、证据冲突、反向证据和待核验问题；只删除机械重复。不得新增模块和来源清单之外的事实、数字、页码或 URL。",
    "生成前验收契约（输出前逐项自检，任何一项不满足都必须在本次成稿中修正）：",
    formatProspectusGenerationAcceptanceChecklist({
      sections: PROSPECTUS_ANALYSIS_SECTIONS,
      dueDiligenceSubsections: REQUIRED_DUE_DILIGENCE_SUBSECTIONS,
      minimumChars: 12000,
      minimumPageReferences: 12
    }),
    "必须依次输出以下一级标题，标题文本必须完全一致：",
    ...PROSPECTUS_ANALYSIS_SECTIONS.map((section) => `# ${section}`),
    "# 参考来源",
    "30秒结论必须包含基本面判断、核心矛盾、判断置信度、估值前提、三条核心逻辑、三个关键风险、反向证据和观点失效条件。",
    `必须保留二级栏目：${REQUIRED_DUE_DILIGENCE_SUBSECTIONS.join("、")}。`,
    "正文至少引用12个不同的真实 Page N。没有可靠参数时不得给出伪精确估值；缺少论文或测评必须明确写成证据缺口。",
    "Bear/Base/Bull 估值情景生成契约：",
    formatProspectusValuationScenarioContract(),
    "结构化估值输入（优先级高于模块稿中的空表或定性占位符）：",
    JSON.stringify(valuationContext, null, 2),
    "权威事实账本（优先级高于模块研究稿；不得改变 predicate、period、scope 或 amount）：",
    JSON.stringify({
      facts: researchDossier.facts || [],
      factLedger: researchDossier.factLedger || {}
    }, null, 2),
    formatProspectusReportPolicy(),
    userFocus ? `用户关注：${singleLine(userFocus)}` : "",
    "公司与文件元数据：",
    JSON.stringify(metadata, null, 2),
    "模块研究稿（只能据此综合）：",
    moduleReports.map((item) => `## 模块：${item.label}\n\n${clipDocumentText(item.report, 12000)}`).join("\n\n---\n\n"),
    "最终参考来源清单：",
    formatModuleSources(externalSources, [])
  ].filter(Boolean).join("\n\n");
}

function buildDeepGenerationCoverage(modules = [], pageCount = 0) {
  const uniquePages = new Set(modules.flatMap((module) => module.pageNumbers || []));
  return {
    depthProfile: "deep",
    moduleCount: modules.length,
    modules: modules.map((module) => ({ key: module.key, label: module.label, pageCount: module.pageNumbers?.length || 0, pageNumbers: module.pageNumbers || [] })),
    uniqueEvidencePageCount: uniquePages.size,
    expectedMinimumEvidencePages: Math.min(40, Math.max(1, Number(pageCount || 0)))
  };
}

function collectModulePreferredPages(researchPlan = {}, researchDossier = {}, categories = []) {
  const accepted = new Set(categories);
  const pages = [];
  for (const claim of [...(researchPlan.materialClaims || []), ...(researchDossier?.claims || [])]) {
    if (!accepted.has(String(claim?.category || "").toLowerCase())) continue;
    pages.push(...(claim.prospectusPages || []), claim?.grounding?.page);
  }
  for (const evidence of researchDossier?.evidence || []) {
    const linked = (evidence.claimIds || []).some((id) => (researchDossier.claims || []).some((claim) => claim.id === id && accepted.has(claim.category)));
    if (linked) pages.push(evidence.prospectusPage);
  }
  if (Array.from(accepted).some((category) => ["financial", "finance", "cash_flow", "debt"].includes(category))) {
    for (const fact of researchDossier?.facts || []) pages.push(fact.page);
  }
  if (Array.from(accepted).some((category) => ["product", "business"].includes(category))) {
    for (const milestone of researchDossier?.companyTimeline || []) pages.push(milestone.prospectusPage);
  }
  if (Array.from(accepted).some((category) => ["competition", "industry"].includes(category))) {
    for (const finding of researchDossier?.industryResearch || []) pages.push(finding.prospectusPage);
  }
  return Array.from(new Set(pages.map(Number).filter((page) => Number.isInteger(page) && page > 0)));
}

function selectModuleDossier(dossier = {}, categories = []) {
  const source = dossier && typeof dossier === "object" ? dossier : {};
  const accepted = new Set(categories);
  const claims = (source.claims || []).filter((claim) => accepted.has(String(claim.category || "").toLowerCase()));
  const claimIds = new Set(claims.map((claim) => claim.id));
  const externalInsights = (source.externalInsights || []).filter((item) => externalInsightMatchesCategories(item, accepted));
  const insightEvidenceIds = new Set(externalInsights.flatMap((item) => item.evidenceIds || []));
  const evidence = (source.evidence || []).filter((item) => (
    (item.claimIds || []).some((id) => claimIds.has(id))
    || insightEvidenceIds.has(item.id)
  ));
  const includesFinancialFacts = categories.some((item) => ["financial", "finance", "cash_flow", "debt"].includes(item));
  const includesCompanyTimeline = categories.some((item) => ["product", "business"].includes(item));
  const includesIndustryResearch = categories.some((item) => ["competition", "industry"].includes(item));
  return {
    sectorAssessment: source.sectorAssessment || {},
    companyTimeline: includesCompanyTimeline ? source.companyTimeline || [] : [],
    industryResearch: includesIndustryResearch ? source.industryResearch || [] : [],
    facts: includesFinancialFacts ? source.facts || [] : [],
    factLedger: includesFinancialFacts ? source.factLedger || {} : {},
    claims,
    evidence,
    externalInsights,
    technicalArtifacts: categories.includes("technology") ? source.technicalArtifacts || [] : [],
    productMap: categories.some((item) => ["product", "business", "technology"].includes(item)) ? source.productMap || [] : [],
    peerMatrix: categories.some((item) => ["competition", "industry"].includes(item)) ? source.peerMatrix || [] : [],
    valuationScenarios: categories.includes("valuation") ? source.valuationScenarios || [] : [],
    valuationEvidence: categories.includes("valuation") ? source.valuationEvidence || {} : {},
    valuationModel: categories.includes("valuation") ? source.valuationModel || null : null,
    valuationDiagnostics: categories.includes("valuation") ? source.valuationDiagnostics || [] : [],
    unresolvedQuestions: source.unresolvedQuestions || [],
    coverage: source.coverage || {}
  };
}

function formatModuleSources(sources = [], categories = []) {
  const accepted = new Set(categories);
  const matching = (Array.isArray(sources) ? sources : []).filter((source) => {
    if (!accepted.size) return true;
    const routes = [
      ...(Array.isArray(source.lanes) ? source.lanes : []),
      ...(Array.isArray(source.sections) ? source.sections : []),
      source.lane,
      source.section
    ].filter(Boolean).join(" ").toLowerCase();
    return Array.from(accepted).some((category) => routes.includes(category));
  });
  const selected = matching.length ? matching : (sources || []).slice(0, 8);
  if (!selected.length) return "未取得可核验外部资料；必须降低外部判断置信度。";
  return selected.slice(0, 14).map((source, index) => [
    `[${source.citationId || `W${index + 1}`}] ${singleLine(source.title || source.url || "外部资料")}`,
    source.url ? `URL：${source.url}` : "",
    source.publishedAt ? `发布日期：${source.publishedAt}` : "",
    source.evidencePolicy ? `使用策略：${source.evidencePolicy.riskLevel || "low"} 风险；单一来源可用；${source.evidencePolicy.requiresAttribution ? "需明确归因" : "可直接引用"}` : "",
    source.snippet ? `摘要：${clipDocumentText(source.snippet, 1000)}` : ""
  ].filter(Boolean).join("\n")).join("\n\n");
}

function externalInsightMatchesCategories(insight = {}, categories = new Set()) {
  const category = String(insight.category || "").toLowerCase();
  const aliases = {
    company_history: ["product", "business"],
    management: ["product", "business", "governance"],
    product_business: ["product", "business"],
    customer_case: ["customer", "customers", "supplier", "business"],
    industry: ["industry"],
    competition: ["competition", "industry"],
    technology: ["technology"],
    technical_benchmark: ["technology"],
    recent_development: ["outlook", "ipo", "business"],
    financial: ["financial", "finance", "cash_flow", "debt"],
    valuation: ["valuation"],
    ownership: ["ownership", "valuation", "governance"],
    governance: ["governance", "risk"],
    regulatory: ["governance", "risk"],
    legal: ["governance", "risk"],
    market_share: ["competition", "industry"]
  };
  return (aliases[category] || [category]).some((item) => categories.has(item));
}

module.exports = {
  DEEP_ANALYSIS_MODULES,
  buildDeepGenerationCoverage,
  buildProspectusDeepAnalysisModules,
  buildProspectusDeepSynthesisPrompt,
  buildProspectusModulePrompt,
  collectModulePreferredPages,
  selectModuleDossier
};
