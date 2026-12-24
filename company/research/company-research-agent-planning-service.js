"use strict";

const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const {
  executeCompanyModelRequest,
  parseModelJsonObject,
  resolveModelRequestUrl: modelRequestUrl
} = require("../../ai/public.js");
const { buildCompanyModelStageKey } = require("../ai/company-model-stage-key.js");
const {
  DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS
} = require("../../shared/company-detail-section-order.js");
const {
  buildStartupResearchPlanningInstruction,
  startupResearchMethodologySnapshot
} = require("../../shared-company/research/startup-research-methodology.js");
const {
  buildResearchSeedPlan,
  dedupeResearchQueries,
  emptyCoverageSummary,
  normalizeResearchPlan,
  researchPlanHasNoActionableGaps,
  uniqueStrings
} = require("./company-research-agent-plan-utils.js");

function createResearchAgentPlanningService({
  appendAuditEvent,
  fetchImpl,
  fieldCoverageService,
  getModelConfig,
  getRuntimeValue,
  identityContextService,
  isAbortError,
  noEvidenceText,
  normalizeWikiText,
  queryPolicyService,
  signalWithTimeout,
  templates
}) {
  async function planResearchQueries(material, context = {}) {
    const fallback = buildFallbackPlan(material);
    if (context.researchPlanCircuitOpen === true) return fallback;
    const config = getModelConfig();
    const apiKey = config.apiKey || getRuntimeValue("DEEPSEEK_API_KEY") || "";
    const companyName = String(material.companyName || "").trim();
    if ((!apiKey && config.requiresApiKey !== false) || !companyName) return fallback;

    try {
      const request = buildPlanningRequest({
        companyName,
        config,
        fallback,
        material,
        noEvidenceText,
        normalizeWikiText,
        templates
      });
      const execution = await executeCompanyModelRequest({
        config,
        apiKey,
        label: "研究计划",
        operation: "research_plan",
        messages: request.messages,
        temperature: request.temperature,
        responseFormat: request.response_format,
        timeoutMs: 20000,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        auditMeta: { companyName },
        usage: { type: "联网检索", meta: { companyName } },
        httpErrorLabel: "DeepSeek",
        parseResponse: (payload) => parseModelJsonObject(
          payload.choices?.[0]?.message?.content || "",
          { errorMessage: "Research plan is not JSON" }
        )
      }, buildCompanyModelStageKey("research-plan:v1", request.messages));
      const plan = normalizeResearchPlan(execution.value, companyName, fallback, fieldCoverageService);
      const safePlan = normalizePlanQueries(plan, material, companyName);
      await appendAuditEvent("research.plan", {
        actor: "Research Agent",
        companyName,
        engine: "deepseek",
        gaps: safePlan.gaps.length,
        actionableGaps: safePlan.coverageSummary.actionable,
        coverageRate: safePlan.coverageSummary.coverageRate,
        queries: safePlan.queries.map((item) => item.query),
        intendedFields: uniqueStrings(safePlan.queries.flatMap((item) => item.intendedFields)),
        methodology: safePlan.methodology?.id || ""
      });
      return safePlan.queries.length || researchPlanHasNoActionableGaps(safePlan)
        ? safePlan
        : fallback;
    } catch (error) {
      if (isAbortError(error)) throw error;
      context.researchPlanCircuitOpen = true;
      await appendAuditEvent("research.plan.fallback", {
        actor: "Research Agent",
        companyName,
        reason: error.message,
        circuitOpen: true
      });
      return fallback;
    }
  }

  function buildFallbackPlan(material) {
    const companyName = String(material.companyName || "").trim();
    if (!companyName) return { coverage: [], coverageSummary: emptyCoverageSummary(), gaps: [], queries: [] };
    const seed = buildResearchSeedPlan(material.researchPlan);
    const coverage = fieldCoverageService.assessCoverage({
      material,
      existingEntry: material.existingEntry,
      semanticCoverage: seed.coverage
    });
    const generatedQueries = fieldCoverageService.buildGapQueries(companyName, coverage, {
      maxQueries: 8
    });
    const queries = dedupeResearchQueries([
      ...seed.queries,
      ...generatedQueries
    ].map((query) => queryPolicyService.normalizeQuery(
      query,
      resolveIdentityContext(material, companyName)
    ))).slice(0, 8);
    return {
      engine: "company_deep_research",
      version: 2,
      coverage,
      coverageSummary: fieldCoverageService.summarizeCoverage(coverage),
      gaps: fieldCoverageService.coverageGaps(coverage),
      queries,
      methodology: startupResearchMethodologySnapshot()
    };
  }

  function normalizePlanQueries(plan, material, companyName) {
    const identityContext = resolveIdentityContext(material, companyName);
    return {
      ...plan,
      queries: dedupeResearchQueries(
        plan.queries.map((query) => queryPolicyService.normalizeQuery(query, identityContext))
      ).slice(0, 8)
    };
  }

  function resolveIdentityContext(material, companyName) {
    return material.companyIdentityContext
      || identityContextService.buildIdentityContext({ companyName, material });
  }

  async function recordCoverageObservation(companyName, plan, context) {
    await safeRecordAudit("research.coverage.observed", {
      actor: "Research Agent",
      companyName,
      round: plan.round,
      coverage: plan.coverageSummary,
      actionableFields: plan.coverage
        .filter((item) => item.status !== "sufficient")
        .map((item) => item.field),
      intendedFields: uniqueStrings(plan.queries.flatMap((item) => item.intendedFields || [])),
      queryCount: plan.queries.length
    }, context);
  }

  async function safeRecordAudit(event, detail, context = {}) {
    try {
      await appendAuditEvent(event, detail);
    } catch (error) {
      context.reportProgress?.({
        stage: "external-search-observability",
        message: "字段覆盖观测写入失败，研究流程继续。",
        detail: String(error?.message || error).slice(0, 500)
      });
    }
  }

  return {
    buildFallbackPlan,
    planResearchQueries,
    recordCoverageObservation,
    safeRecordAudit
  };
}

function buildPlanningRequest({
  companyName,
  config,
  fallback,
  material,
  noEvidenceText,
  normalizeWikiText,
  templates
}) {
  return {
    model: config.model,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [{
      role: "system",
      content: [
        "你是企业 Wiki 的字段证据覆盖评估器和检索规划器，只输出 JSON。",
        `任务：逐项评估 ${DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS.length} 个国内公司核心栏目是否有可核验来源证据，只针对证据缺口生成下一批检索词。`,
        `栏目：${DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS.join("、")}。`,
        "输出格式：{\"coverage\":[{\"field\":\"栏目\",\"status\":\"missing|weak|sufficient|conflicted\",\"reason\":\"...\",\"sourceCount\":0,\"evidenceUrls\":[]}],\"queries\":[{\"section\":\"检索主题\",\"intendedFields\":[\"栏目\"],\"priority\":100,\"mode\":\"evidence_gap|conflict_resolution\",\"query\":\"检索关键词\",\"queryTerms\":[{\"value\":\"词项\",\"status\":\"company|generic|verified|hypothesis|conflicted\",\"sourceUrl\":\"\",\"evidenceQuote\":\"\"}]}]}。",
        "sufficient 必须有正文中的直接事实证据；搜索摘要、标题、关键词命中、系统占位文本不能算充分证据。",
        "CEO 必须有姓名和 CEO/首席执行官原始身份；创始团队必须有姓名和创始人/联合创始人原始身份，否则只能 weak 或 missing。",
        "来源互相矛盾时标记 conflicted，并生成用于消解冲突的定向检索词。",
        "普通 evidence_gap 查询只能使用公司名、通用栏目词和 identityContext 中 verified 的动态事实；不得使用 hypothesis 或 conflicted 事实。",
        "hypothesis/conflicted 事实只能进入 conflict_resolution 查询。每个动态事实必须附 sourceUrl 和正文 evidenceQuote；无法映射来源时不要使用。",
        "不要生成最终正文，不要编造事实，不要因为栏目可能未公开而伪造 sufficient。",
        buildStartupResearchPlanningInstruction(),
        "只为 missing、weak 或 conflicted 栏目生成 query；每条 query 必须包含公司名或简称；最多 5 条，并尽量让一条查询覆盖同组多个缺口。"
      ].join("\n")
    }, {
      role: "user",
      content: [
        `公司名：${companyName}`,
        `现有模板栏目：${(templates.公司 || []).join("、")}`,
        `无证据占位文本：${noEvidenceText}`,
        "已验证公司身份上下文：",
        JSON.stringify(material.companyIdentityContext || {}),
        "上一轮结构化覆盖状态：",
        JSON.stringify(fallback.coverage),
        "已有材料与完整来源正文摘录：",
        normalizeWikiText(material.text || "", { keepParagraphs: true }).slice(0, 16000)
      ].join("\n\n")
    }]
  };
}

module.exports = {
  buildPlanningRequest,
  createResearchAgentPlanningService
};
