"use strict";

const { Result } = require("../shared/result.js");
const { clipDocumentText, singleLine, hashDocumentValue } = require("../shared/document-analysis-utils.js");
const { selectProspectusEvidencePages } = require("./prospectus-evidence-selector.js");
const { enrichProspectusSourceQuality, normalizeTier } = require("./prospectus-source-quality-service.js");
const { formatProspectusReportPolicy } = require("./prospectus-report-policy.js");
const { buildProspectusValuationModel } = require("./prospectus-valuation-model.js");
const {
  buildProspectusValuationEvidenceSchema,
  formatProspectusValuationEvidenceInstructions,
  normalizeProspectusValuationScenarios,
  normalizeProspectusValuationEvidence
} = require("./prospectus-valuation-evidence-service.js");
const { normalizeProspectusFactLedger } = require("./prospectus-fact-ledger-service.js");
const {
  normalizeCompanyTimeline,
  normalizeIndustryResearch
} = require("./prospectus-company-industry-research-service.js");
const {
  formatProspectusExternalEvidencePolicy,
  normalizeProspectusExternalInsights
} = require("./prospectus-external-evidence-policy-service.js");

function createProspectusResearchDossierService({
  structuredJsonModelService = null,
  factLedgerService = { normalizeFacts: normalizeProspectusFactLedger },
  now = () => new Date().toISOString()
} = {}) {
  async function buildDossier(input = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) return Result.fail("招股书结构化尽调服务未启用");
    try {
      const metadata = input.metadata || {};
      context.reportProgress?.({
        stage: "prospectus-evidence-dossier",
        stageIndex: 4,
        message: "正在构建主张、技术材料和估值证据档案。",
        detail: "结构化模型正在归因外部证据，并核验匿名客户、论文、测评和估值口径。",
        monitor: { kind: "prospectus", activity: "evidence_dossier", method: "structured_json_model" }
      });
      const result = await structuredJsonModelService.generateJson({
        label: "招股书结构化证据档案",
        operation: "prospectus_research_dossier",
        checkpointVersion: "prospectus-research-dossier-v1",
        prompt: buildResearchDossierPrompt(input),
        timeoutMs: 150000,
        maxTokens: 14000,
        usageType: "公司研究",
        auditMeta: { companyName: metadata.companyName || "", externalSourceCount: input.externalSources?.length || 0 }
      }, context);
      if (!result.ok) {
        context.reportProgress?.({
          stage: "prospectus-evidence-dossier",
          stageIndex: 4,
          status: "failed",
          message: "结构化证据档案生成失败。",
          detail: result.error || "结构化证据档案模型失败",
          monitor: { kind: "prospectus", activity: "evidence_dossier", method: "structured_json_model", failed: true, failClosed: true }
        });
        return Result.fail(result.error || "结构化证据档案模型失败");
      }
      const dossier = normalizeResearchDossier(result.value, input, {
        status: "complete",
        method: "structured_json_model",
        model: result.model || "",
        inputSourceCount: input.externalSources?.length || 0,
        generatedAt: now()
      }, { factLedgerService });
      return Result.ok({ dossier });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { buildDossier };
}

function buildResearchDossierPrompt({ metadata = {}, parsedProspectus = {}, researchPlan = {}, externalSources = [] } = {}) {
  const pages = selectProspectusEvidencePages(parsedProspectus.pages || [], { maxPages: 28, maxCharsPerPage: 1800 });
  return [
    "你是 IPO 的结构化尽调分析器。只输出一个 JSON 对象，不生成 Markdown 报告。",
    "你的任务是把招股书重大主张与外部证据建立可审计关系。论文数量、专利数量、公司新闻稿不能直接证明产品壁垒。",
    "下列政策同样约束证据档案，后续报告会直接复用；不得在此阶段制造未经来源锚定的主张：",
    formatProspectusReportPolicy(),
    formatProspectusExternalEvidencePolicy(),
    "claims 必须逐项沿用研究计划中的 id 和 statement，不得改写、扩写或新增计划外主张。claimType=research_question 的项目只能标记 not_found，不能改成 company_claim_only 或 contradicted。",
    "externalInsights 专门保存招股书没有披露或披露不完整、但外部搜索找到的新内容，不受 claims 必须沿用研究计划主张的限制。每项至少引用一个 evidence id；一个可追溯来源即可保留，来源较弱时标记 attributed，不得因为不是 A/B 级或缺少第二来源而丢弃。",
    "externalInsights 的 novelty：supplement=补充招股书缺失内容，post_filing=招股书截止日后新进展，context=行业或技术背景，confirmation=只确认招股书已有披露。优先提取 supplement 和 post_filing。",
    "externalInsights 的 riskLevel：公司历程、产品、行业与期后进展通常为 low；团队、客户案例、竞争与技术通常为 medium；财务、估值、股权、监管法律、匿名主体实名、市场份额和独立性能结论为 high。",
    "只有来源明确支持时才能标记 verified；未找到证据应标记 not_found，不得写成事实不存在。",
    "论文必须说明作者/机构角色、测试环境、结果、限制、代码数据可用性和产品映射。测评必须说明测试方、硬件/负载、基线、指标和是否独立。",
    "匿名客户或供应商默认不得实名映射。只有同一个外部来源同时精确匹配年度、排名、收入/采购占比、上市状态和业务描述，才可标记 verified；任何一项缺失或冲突都必须标记 not_verified 或 conflicted，并保持匿名。",
    "同行必须区分直接竞争者、替代技术和客户自建。估值必须给出 bear/base/bull 三种情景；发行价未披露时只能给边界和前提。",
    formatProspectusValuationEvidenceInstructions(),
    "facts 是招股书权威事实账本。首期只抽取财务事实；每项必须逐字引用同一 page 的 quote，并严格区分税前利润、所得税费用、净利润、归母净利润和经营活动现金流。不要从计算结果反推或改写 quote。",
    "收入事实若用于整体估值，quote 必须直接披露公司/合并口径的总收入；不得把多个产品线、地区或业务分部收入相加后标记为 consolidated/company。只有分项披露时 scope 必须写 segment，且不能作为估值 baseFactId。",
    "对招股书已披露的最新年度或中期，至少尝试抽取收入、税前利润、所得税费用、净利润、归母净利润和经营活动现金流；确实未披露的指标直接省略，不得填零或猜测。",
    "facts.amount.raw 保留表内原始数字，去掉千位逗号也可以；unit 只能是 yuan/thousand/million/hundred_million/percent，currency 只能是 CNY/HKD/USD。period 使用 2026-Q1、2025-FY 等明确期间；scope 使用 consolidated/parent_attributable/company/segment/unknown。",
    "来源等级：A=监管/交易所/论文出版方/专利或标准机构/真正独立测评；B=客户或合作伙伴案例、作者仓库、会议材料；C=公司官网或公司稿件；D=媒体转述或来源不明。",
    "输出 schema：",
    JSON.stringify({
      sectorAssessment: { key: "playbook key", rationale: "行业判断", confidence: "high|medium|low" },
      companyTimeline: [{ date: "YYYY-MM或明确期间", category: "设立|产品|组织|融资|商业化|上市", event: "关键事件", significance: "对公司发展的意义", prospectusPage: 1, evidenceQuote: "该页逐字原文或空", evidenceIds: ["外部 evidence id"] }],
      industryResearch: [{ dimension: "definition|value_chain|market_size|growth_driver|competition|company_position|risk", finding: "行业研究结论", prospectusPage: 1, evidenceQuote: "该页逐字原文或空", evidenceIds: ["外部 evidence id"], limitation: "证据边界" }],
      facts: [{ id: "稳定 fact id", domain: "financial", predicate: "revenue|gross_profit|operating_profit|profit_before_tax|income_tax_expense|net_profit|net_profit_attributable_to_owners|operating_cash_flow|cash_and_cash_equivalents|accounts_receivable|inventory|total_debt|customer_share", period: "2026-Q1", scope: "consolidated|parent_attributable|company|segment|unknown", amount: { raw: "2877483", unit: "thousand", currency: "CNY" }, page: 24, quote: "该页逐字原文" }],
      claims: [{ id: "沿用计划 claim id", category: "product|technology|financial|competition|valuation|governance", statement: "主张", status: "verified|partially_verified|company_claim_only|contradicted|not_found", confidence: "high|medium|low", prospectusPages: [1], evidenceIds: ["evidence id"], counterEvidenceIds: [], investmentImpact: "影响", caveat: "限制" }],
      evidence: [{ id: "evidence id", claimIds: ["claim id"], relation: "support|counter|context", evidenceType: "filing|official_profile|leadership_profile|recent_development|paper|patent|benchmark|repo|customer_case|industry_research|regulatory|transaction", sourceTier: "A|B|C|D", independence: "independent|company|partner|unknown", title: "标题", url: "URL或空", prospectusPage: 0, publishedAt: "日期或空", finding: "证据实际说明什么", limitation: "不能说明什么" }],
      externalInsights: [{ id: "洞察 id", category: "company_history|management|product_business|customer_case|industry|competition|technology|recent_development|financial|valuation|ownership|governance|regulatory|legal|market_share|technical_benchmark", statement: "外部来源新增事实或背景", significance: "为什么值得补入报告", novelty: "supplement|post_filing|context|confirmation", riskLevel: "low|medium|high", evidenceIds: ["evidence id"], limitation: "来源或口径限制" }],
      technicalArtifacts: [{ id: "artifact id", artifactType: "paper|patent|benchmark|repo|standard|certification|customer_case", title: "标题", identifier: "DOI/专利号/仓库或空", url: "URL", companyRole: "公司及人员角色", method: "方法和测试环境", measuredResult: "结果", baselines: "基线", reproducibility: "high|medium|low|unknown", productMapping: "对应产品模块", relevance: "direct_product_evidence|enabling_technology|team_capability|tangential", limitations: "限制" }],
      productMap: [{ product: "产品", components: ["组件"], proprietaryBoundary: "自研/开源/采购边界", revenueLink: "收入关系", customerProof: "商业证据", unresolved: "缺口" }],
      peerMatrix: [{ name: "同行或替代方案", relationship: "direct|substitute|customer_build", productScope: "范围", technicalComparison: "技术比较", commercialComparison: "商业比较", valuationSnapshot: "估值口径", evidenceIds: ["evidence id"] }],
      anonymousEntityMappings: [{ entityType: "customer|supplier", anonymousLabel: "客户B", resolvedName: "候选实名或空", status: "verified|not_verified|conflicted", matchingDimensions: { year: true, rank: true, share: true, listingStatus: true, businessDescription: true }, evidenceIds: ["evidence id"], caveat: "映射限制" }],
      ...buildProspectusValuationEvidenceSchema(),
      unresolvedQuestions: [{ question: "问题", investmentImpact: "影响", requiredEvidence: "需要什么证据", searchCoverage: "已经查了什么" }],
      coverage: { searchedLanes: ["lane"], tierABSourceCount: 0, independentBenchmarkCount: 0, artifactCount: 0, claimCoverageRatio: 0, limitations: ["覆盖限制"] }
    }, null, 2),
    "公司与文件元数据：",
    JSON.stringify(metadata, null, 2),
    "行业剧本和研究计划：",
    JSON.stringify(researchPlan, null, 2),
    "本轮外部来源（只能引用这些 URL）：",
    formatDossierSources(externalSources),
    "招股书页码证据：",
    pages.map((page) => `Page ${page.page}\n${page.text}`).join("\n\n---\n\n")
  ].join("\n\n");
}

function normalizeResearchDossier(value = {}, input = {}, generation = {}, {
  factLedgerService = { normalizeFacts: normalizeProspectusFactLedger }
} = {}) {
  const plan = input.researchPlan || {};
  const sourceByUrl = new Map((input.externalSources || []).map((source) => [singleLine(source.url), enrichProspectusSourceQuality(source)]));
  const evidence = normalizeEvidence(value.evidence, sourceByUrl);
  const evidenceIds = new Set(evidence.map((item) => item.id));
  const externalEvidenceIds = new Set(evidence.filter((item) => item.url).map((item) => item.id));
  const externalInsights = normalizeProspectusExternalInsights(value.externalInsights, evidence);
  const planClaims = new Map((plan.materialClaims || []).map((claim) => [claim.id, claim]));
  const claims = normalizeDossierClaims(value.claims, planClaims, evidenceIds, externalEvidenceIds);
  for (const [id, claim] of planClaims) {
    if (!claims.some((item) => item.id === id)) claims.push(normalizeDossierClaim({ ...claim, status: "not_found", confidence: "low" }, claim, evidenceIds, externalEvidenceIds));
  }
  const technicalArtifacts = normalizeTechnicalArtifacts(value.technicalArtifacts);
  const coverage = normalizeCoverage(value.coverage, { plan, claims, evidence, externalInsights, technicalArtifacts });
  const factLedger = factLedgerService.normalizeFacts(value.facts, input.parsedProspectus?.pages || []);
  const valuationEvidence = normalizeProspectusValuationEvidence(value.valuationEvidence, {
    evidenceIds,
    pageNumbers: new Set((input.parsedProspectus?.pages || []).map((page) => positiveInteger(page?.page)).filter(Boolean))
  });
  const dossier = {
    version: 5,
    sectorAssessment: normalizeSectorAssessment(value.sectorAssessment, plan),
    companyTimeline: normalizeCompanyTimeline(value.companyTimeline, input.parsedProspectus?.pages || [], externalEvidenceIds),
    industryResearch: normalizeIndustryResearch(value.industryResearch, input.parsedProspectus?.pages || [], externalEvidenceIds),
    facts: factLedger.facts,
    factLedger: {
      version: factLedger.version,
      relations: factLedger.relations,
      diagnostics: factLedger.diagnostics
    },
    claims: claims.slice(0, 24),
    evidence: evidence.slice(0, 80),
    externalInsights,
    technicalArtifacts: technicalArtifacts.slice(0, 30),
    productMap: normalizeProductMap(value.productMap),
    peerMatrix: normalizePeerMatrix(value.peerMatrix),
    anonymousEntityMappings: normalizeAnonymousEntityMappings(value.anonymousEntityMappings, evidenceIds),
    valuationEvidence,
    valuationScenarios: normalizeProspectusValuationScenarios(value.valuationScenarios),
    unresolvedQuestions: normalizeUnresolvedQuestions(value.unresolvedQuestions),
    coverage,
    generation: normalizeGeneration(value.generation, generation)
  };
  const valuation = buildProspectusValuationModel(dossier);
  dossier.valuationModel = valuation.ok ? valuation.model : null;
  dossier.valuationDiagnostics = valuation.ok
    ? valuation.diagnostics
    : [{ code: "valuation_model_unavailable", message: String(valuation.error || "估值模型不可用") }];
  return dossier;
}

function buildFallbackResearchDossier(input = {}) {
  const plan = input.researchPlan || {};
  const evidence = (input.externalSources || []).map((source, index) => normalizeEvidenceItem({
    id: source.citationId || `evidence_web_${index + 1}`,
    claimIds: source.claimIds || [],
    relation: "context",
    evidenceType: source.artifactType || "web_source",
    title: source.title,
    url: source.url,
    publishedAt: source.publishedAt,
    finding: source.snippet,
    limitation: "结构化证据模型不可用，需人工核验原文。"
  }, new Map([[singleLine(source.url), enrichProspectusSourceQuality(source)]])));
  return normalizeResearchDossier({
    sectorAssessment: { key: plan.sectorKey, rationale: plan.sectorRationale, confidence: "low" },
    companyTimeline: [],
    industryResearch: [],
    facts: [],
    claims: (plan.materialClaims || []).map((claim) => ({ ...claim, status: "not_found", confidence: "low", caveat: "结构化尽调降级" })),
    evidence,
    externalInsights: (input.externalSources || []).map((source, index) => ({
      id: `external_insight_${index + 1}`,
      category: source.coverageKey || source.lane || source.artifactType || "context",
      statement: source.snippet || source.title || "",
      significance: "保留外部搜索发现，供报告带归因补充。",
      novelty: source.coverageKey === "outlook_updates" ? "post_filing" : "supplement",
      evidenceIds: [source.citationId || `evidence_web_${index + 1}`],
      limitation: "结构化证据模型不可用，只能按来源原意带归因使用。"
    })),
    technicalArtifacts: [],
    productMap: [],
    peerMatrix: [],
    valuationScenarios: normalizeProspectusValuationScenarios(),
    unresolvedQuestions: (plan.gaps || []).map((gap) => ({ question: gap.reason, investmentImpact: gap.section, requiredEvidence: "A/B级原始资料", searchCoverage: "已执行规划查询，结构化归因失败" })),
    coverage: { limitations: ["结构化尽调模型失败，使用搜索结果降级档案。"] }
  }, input, {
    status: "degraded",
    method: "deterministic_fallback",
    inputSourceCount: input.externalSources?.length || 0
  });
}

function normalizeEvidence(values, sourceByUrl) {
  return (Array.isArray(values) ? values : []).map((item) => normalizeEvidenceItem(item, sourceByUrl)).filter((item) => item.title || item.finding);
}

function normalizeEvidenceItem(item = {}, sourceByUrl = new Map()) {
  const url = singleLine(item.url);
  const source = sourceByUrl.get(url) || enrichProspectusSourceQuality(item);
  const title = singleLine(item.title || source.title).slice(0, 500);
  return {
    id: singleLine(item.id) || hashDocumentValue(`${url}:${title}:${item.prospectusPage || 0}`, "evidence"),
    citationId: singleLine(source.citationId),
    claimIds: stringList(item.claimIds),
    relation: enumValue(item.relation, ["support", "counter", "context"], "context"),
    evidenceType: singleLine(item.evidenceType || source.artifactType || "web_source").toLowerCase(),
    sourceTier: normalizeTier(item.sourceTier) || source.sourceTier || "D",
    independence: enumValue(item.independence || source.independence, ["independent", "company", "partner", "unknown"], "unknown"),
    title,
    url,
    prospectusPage: positiveInteger(item.prospectusPage),
    publishedAt: singleLine(item.publishedAt || source.publishedAt),
    finding: clipDocumentText(item.finding || source.snippet || "", 1600),
    limitation: clipDocumentText(item.limitation || "", 900)
  };
}

function normalizeDossierClaims(values, planClaims, evidenceIds, externalEvidenceIds) {
  return (Array.isArray(values) ? values : [])
    .filter((item) => !planClaims.size || planClaims.has(item?.id))
    .map((item) => normalizeDossierClaim(item, planClaims.get(item?.id), evidenceIds, externalEvidenceIds))
    .filter((item) => item.statement);
}

function normalizeDossierClaim(item = {}, planClaim = {}, evidenceIds = new Set(), externalEvidenceIds = new Set()) {
  const linkedEvidenceIds = stringList(item.evidenceIds).filter((id) => evidenceIds.has(id));
  const linkedCounterEvidenceIds = stringList(item.counterEvidenceIds).filter((id) => evidenceIds.has(id));
  const hasExternalEvidence = [...linkedEvidenceIds, ...linkedCounterEvidenceIds].some((id) => externalEvidenceIds.has(id));
  const claimType = planClaim.claimType === "research_question" ? "research_question" : "prospectus_fact";
  const requestedStatus = enumValue(item.status, ["verified", "partially_verified", "company_claim_only", "contradicted", "not_found"], "not_found");
  const status = claimType === "research_question"
    ? "not_found"
    : hasExternalEvidence
      ? requestedStatus
      : planClaim.grounding?.status === "verified"
        ? "company_claim_only"
        : planClaim.id
          ? "not_found"
          : requestedStatus;
  return {
    id: singleLine(item.id || planClaim.id) || hashDocumentValue(item.statement || planClaim.statement || "claim", "claim"),
    category: singleLine(item.category || planClaim.category || "other").toLowerCase(),
    statement: singleLine(planClaim.statement || item.statement).slice(0, 800),
    status,
    confidence: status === "not_found" ? "low" : enumValue(item.confidence, ["high", "medium", "low"], "low"),
    importance: singleLine(item.importance || planClaim.importance || "medium"),
    prospectusPages: pageList(item.prospectusPages || planClaim.prospectusPages),
    prospectusQuote: singleLine(planClaim.prospectusQuote).slice(0, 900),
    claimType,
    grounding: planClaim.grounding && typeof planClaim.grounding === "object" ? planClaim.grounding : {},
    evidenceIds: linkedEvidenceIds,
    counterEvidenceIds: linkedCounterEvidenceIds,
    investmentImpact: clipDocumentText(item.investmentImpact || "", 800),
    caveat: clipDocumentText(item.caveat || "", 800)
  };
}

function normalizeTechnicalArtifacts(values) {
  return (Array.isArray(values) ? values : []).map((item) => {
    const title = singleLine(item?.title).slice(0, 500);
    return {
      id: singleLine(item?.id) || hashDocumentValue(`${item?.artifactType}:${item?.identifier}:${title}`, "artifact"),
      artifactType: singleLine(item?.artifactType || "other").toLowerCase(),
      title,
      identifier: singleLine(item?.identifier),
      url: singleLine(item?.url),
      companyRole: clipDocumentText(item?.companyRole || "", 700),
      method: clipDocumentText(item?.method || "", 1000),
      measuredResult: clipDocumentText(item?.measuredResult || "", 700),
      baselines: clipDocumentText(item?.baselines || "", 700),
      reproducibility: enumValue(item?.reproducibility, ["high", "medium", "low", "unknown"], "unknown"),
      productMapping: clipDocumentText(item?.productMapping || "", 700),
      relevance: enumValue(item?.relevance, ["direct_product_evidence", "enabling_technology", "team_capability", "tangential"], "tangential"),
      limitations: clipDocumentText(item?.limitations || "", 800)
    };
  }).filter((item) => item.title);
}

function normalizeProductMap(values) {
  return (Array.isArray(values) ? values : []).map((item) => ({
    product: singleLine(item?.product).slice(0, 300),
    components: stringList(item?.components).slice(0, 20),
    proprietaryBoundary: clipDocumentText(item?.proprietaryBoundary || "", 900),
    revenueLink: clipDocumentText(item?.revenueLink || "", 900),
    customerProof: clipDocumentText(item?.customerProof || "", 900),
    unresolved: clipDocumentText(item?.unresolved || "", 700)
  })).filter((item) => item.product).slice(0, 20);
}

function normalizePeerMatrix(values) {
  return (Array.isArray(values) ? values : []).map((item) => ({
    name: singleLine(item?.name).slice(0, 300),
    relationship: enumValue(item?.relationship, ["direct", "substitute", "customer_build"], "substitute"),
    productScope: clipDocumentText(item?.productScope || "", 700),
    technicalComparison: clipDocumentText(item?.technicalComparison || "", 900),
    commercialComparison: clipDocumentText(item?.commercialComparison || "", 900),
    valuationSnapshot: clipDocumentText(item?.valuationSnapshot || "", 700),
    evidenceIds: stringList(item?.evidenceIds)
  })).filter((item) => item.name).slice(0, 16);
}

function normalizeAnonymousEntityMappings(values, evidenceIds = new Set()) {
  return (Array.isArray(values) ? values : []).map((item) => {
    const dimensions = item?.matchingDimensions || {};
    const matchingDimensions = {
      year: dimensions.year === true,
      rank: dimensions.rank === true,
      share: dimensions.share === true,
      listingStatus: dimensions.listingStatus === true,
      businessDescription: dimensions.businessDescription === true
    };
    const requestedStatus = enumValue(item?.status, ["verified", "not_verified", "conflicted"], "not_verified");
    const linkedEvidenceIds = stringList(item?.evidenceIds).filter((id) => evidenceIds.has(id));
    const fullyMatched = Object.values(matchingDimensions).every(Boolean) && linkedEvidenceIds.length > 0;
    return {
      entityType: enumValue(item?.entityType, ["customer", "supplier"], "customer"),
      anonymousLabel: singleLine(item?.anonymousLabel).slice(0, 120),
      resolvedName: singleLine(item?.resolvedName).slice(0, 300),
      status: requestedStatus === "verified" && fullyMatched ? "verified" : requestedStatus === "conflicted" ? "conflicted" : "not_verified",
      matchingDimensions,
      evidenceIds: linkedEvidenceIds,
      caveat: clipDocumentText(item?.caveat || "", 700)
    };
  }).filter((item) => item.anonymousLabel).slice(0, 30);
}

function normalizeGeneration(value = {}, injected = {}) {
  const source = Object.keys(injected || {}).length ? injected : value;
  return {
    status: enumValue(source.status, ["complete", "degraded"], "complete"),
    method: singleLine(source.method || "unknown"),
    model: singleLine(source.model),
    inputSourceCount: Math.max(0, Number(source.inputSourceCount || 0)),
    generatedAt: singleLine(source.generatedAt)
  };
}

function normalizeUnresolvedQuestions(values) {
  return (Array.isArray(values) ? values : []).map((item) => ({
    question: singleLine(item?.question).slice(0, 700),
    investmentImpact: clipDocumentText(item?.investmentImpact || "", 700),
    requiredEvidence: clipDocumentText(item?.requiredEvidence || "", 700),
    searchCoverage: clipDocumentText(item?.searchCoverage || "", 900)
  })).filter((item) => item.question).slice(0, 24);
}

function normalizeSectorAssessment(value = {}, plan = {}) {
  return {
    key: singleLine(value.key || plan.sectorKey || "generic"),
    label: singleLine(plan.sectorLabel || plan.playbook?.label || "通用企业"),
    rationale: clipDocumentText(value.rationale || plan.sectorRationale || "", 800),
    confidence: enumValue(value.confidence, ["high", "medium", "low"], "low")
  };
}

function normalizeCoverage(value = {}, { plan, claims, evidence, externalInsights, technicalArtifacts }) {
  const covered = claims.filter((claim) => claim.evidenceIds.length || claim.counterEvidenceIds.length).length;
  return {
    searchedLanes: stringList(value.searchedLanes).length ? stringList(value.searchedLanes) : Object.keys(plan.searchBudget?.byLane || {}),
    tierABSourceCount: evidence.filter((item) => ["A", "B"].includes(item.sourceTier)).length,
    independentBenchmarkCount: evidence.filter((item) => item.evidenceType === "benchmark" && item.independence === "independent").length,
    artifactCount: technicalArtifacts.length,
    claimCoverageRatio: claims.length ? Number((covered / claims.length).toFixed(3)) : 0,
    acceptedExternalInsightCount: externalInsights.filter((item) => item.accepted).length,
    attributedExternalInsightCount: externalInsights.filter((item) => item.disclosureMode === "attributed").length,
    conclusionEligibleExternalInsightCount: externalInsights.filter((item) => item.canSupportConclusion).length,
    limitations: stringList(value.limitations).slice(0, 16)
  };
}

function formatDossierSources(sources) {
  if (!sources.length) return "无外部来源。所有外部主张必须标记 not_found 或 company_claim_only。";
  return sources.map((source, index) => {
    const enriched = enrichProspectusSourceQuality(source);
    const policy = source.evidencePolicy || {};
    const citationId = source.citationId || `W${index + 1}`;
    return `[${citationId}] [${enriched.sourceTier}/${enriched.independence}] ${singleLine(source.title || source.url)}\nURL：${enriched.url}\n查询通道：${stringList(source.lanes || source.sections).join("、") || source.lane || source.section || "other"}\n材料类型：${stringList(source.artifactTypes).join("、") || source.artifactType || "web_source"}\n使用策略：风险 ${policy.riskLevel || "待模型判断"}；单一来源可用；${policy.requiresStrongEvidenceForConclusion ? "仅强证据可支撑最终结论" : "可按来源原意补充正文"}\n摘要：${clipDocumentText(source.snippet || "", 1000)}`;
  }).join("\n\n");
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function stringList(value) {
  return (Array.isArray(value) ? value : []).map(singleLine).filter(Boolean);
}

function pageList(value) {
  return Array.from(new Set((Array.isArray(value) ? value : []).map(Number).filter((page) => Number.isInteger(page) && page > 0))).slice(0, 30);
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

module.exports = {
  createProspectusResearchDossierService,
  buildResearchDossierPrompt,
  normalizeResearchDossier,
  buildFallbackResearchDossier
};
