"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { resolveIndustryResearchTemplate } = require("./industry-research-templates.js");
const {
  buildFallbackIndustryResearchPlan,
  normalizeIndustryResearchPlan,
  normalizeStringList
} = require("./industry-research-plan-schema.js");

function createIndustryResearchPlanService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  limits = {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function planResearch(input = {}, context = {}) {
    const title = String(input.title || "").trim();
    const template = resolveIndustryResearchTemplate(input.template);
    const requirements = normalizeRequirements(input.requirements);
    if (!title) return Result.fail("行业研究规划缺少标题");
    if (!structuredJsonModelService?.generateJson) return Result.fail("行业研究规划模型未配置");
    const startedAt = now();
    context.reportProgress?.({
      stage: "industry-research-planning",
      stageIndex: 0,
      message: `正在为「${title}」扩展研究框架。`,
      detail: "系统将生成研究问题、章节映射、查询组和证据需求；规划失败会自动回退固定模板。"
    });
    await audit.record("industry.research.plan_started", {
      actor: "行业研究规划",
      title,
      researchTemplate: template.key,
      requirementCount: requirements.length
    }).catch(() => {});
    const generated = await structuredJsonModelService.generateJson({
      label: "行业研究结构化规划",
      operation: "industry_research_plan",
      checkpointVersion: "industry-research-plan-v1",
      prompt: buildIndustryResearchPlanPrompt({
        title,
        template,
        requirements
      }),
      timeoutMs: 90000,
      maxTokens: 6000,
      maxAttempts: 2,
      temperature: 0,
      usageType: "行业研究",
      auditMeta: {
        title: title.slice(0, 300),
        researchTemplate: template.key,
        requirementCount: requirements.length
      }
    }, context);
    if (!generated.ok) {
      await audit.record("industry.research.plan_failed", {
        actor: "行业研究规划",
        title,
        researchTemplate: template.key,
        reason: generated.error || "结构化规划模型失败"
      }).catch(() => {});
      return Result.fail(generated.error || "行业研究规划失败");
    }
    const normalized = normalizeIndustryResearchPlan(generated.value, {
      title,
      template: template.key,
      status: "generated",
      generatedAt: now(),
      model: generated.model || "",
      limits
    });
    if (!normalized.ok) {
      await audit.record("industry.research.plan_failed", {
        actor: "行业研究规划",
        title,
        researchTemplate: template.key,
        reason: normalized.error
      }).catch(() => {});
      return normalized;
    }
    const durationMs = elapsedMs(startedAt, now());
    const plan = { ...normalized.plan, durationMs };
    await audit.record("industry.research.plan_completed", {
      actor: "行业研究规划",
      title,
      researchTemplate: template.key,
      model: generated.model || "",
      durationMs,
      questionCount: plan.questions.length,
      sectionCount: plan.sections.length,
      queryGroupCount: plan.queryGroups.length
    }).catch(() => {});
    context.reportProgress?.({
      stage: "industry-research-planning",
      stageIndex: 0,
      status: "success",
      message: `「${title}」研究框架已生成。`,
      detail: `研究问题：${plan.questions.length}；章节：${plan.sections.length}；查询组：${plan.queryGroups.length}`
    });
    return Result.ok({ plan, model: generated.model || "", durationMs });
  }

  async function planResearchWithFallback(input = {}, context = {}) {
    const result = await planResearch(input, context);
    if (result.ok) return result;
    const fallback = buildFallbackIndustryResearchPlan({
      title: input.title,
      template: input.template,
      requirements: normalizeRequirements(input.requirements),
      reason: result.error,
      generatedAt: now()
    });
    await audit.record("industry.research.plan_fallback", {
      actor: "行业研究规划",
      title: input.title || "",
      researchTemplate: resolveIndustryResearchTemplate(input.template).key,
      reason: result.error,
      sectionCount: fallback.sections.length,
      queryGroupCount: fallback.queryGroups.length
    }).catch(() => {});
    context.reportProgress?.({
      stage: "industry-research-planning",
      stageIndex: 0,
      status: "warn",
      message: `「${input.title || ""}」AI 研究规划不可用，已自动使用固定模板继续。`,
      detail: result.error || "行业研究规划失败"
    });
    return Result.ok({
      plan: fallback,
      model: "",
      durationMs: 0,
      warning: `研究规划已回退固定模板：${result.error}`
    });
  }

  return {
    planResearch,
    planResearchWithFallback
  };
}

function buildIndustryResearchPlanPrompt({
  title = "",
  template = {},
  requirements = []
} = {}) {
  return [
    "你是行业研究项目的规划器。只输出 JSON，不撰写报告正文。",
    "请在内部充分分析题目，但不要输出思维链、推理过程或自我对话，只输出可审计的研究计划和简短 decisionSummary。",
    "固定模板栏目是最低覆盖要求；可以增加跨技术、产业链、商业、投资和风险的研究子题，但不得删除固定栏目。",
    "每个动态子题必须映射到一个固定模板栏目；确实跨栏目的子题可选择最主要的栏目。",
    "查询必须是搜索引擎可执行的中文或英文短查询，避免直接重复整篇标题。",
    "市场规模、财务、性能基准、份额、日期、融资估值和监管结论标为 critical/high，并指定优先证据类型。",
    "公司官网可作为公司、产品、生态和产业链事实来源；论文、官方文档、监管资料和权威研究用于对应事实。",
    "输出 JSON 结构：",
    JSON.stringify({
      objective: "",
      decisionSummary: "",
      scope: {
        included: [],
        excluded: [],
        geography: [],
        timeHorizon: ""
      },
      definitions: [{
        term: "",
        definition: "",
        ambiguities: []
      }],
      questions: [{
        id: "q1",
        question: "",
        importance: "critical|high|medium|low",
        evidenceTypes: []
      }],
      sections: [{
        id: "s1",
        title: "",
        templateSection: "",
        questionIds: ["q1"],
        requiredEvidence: [],
        claimRisk: "critical|high|medium|low"
      }],
      queryGroups: [{
        id: "search_s1",
        sectionIds: ["s1"],
        queries: [],
        preferredSourceTypes: []
      }],
      entities: [{
        name: "",
        type: "company|technology|product|institution|market|other",
        aliases: [],
        relevantSectionIds: ["s1"]
      }]
    }),
    JSON.stringify({
      research: {
        title: String(title || "").slice(0, 500),
        template: template.key || "",
        templateLabel: template.label || "",
        templateFocus: template.focus || "",
        requiredTemplateSections: template.sections || [],
        templateRequirements: template.requirements || [],
        userRequirements: normalizeRequirements(requirements)
      }
    })
  ].join("\n");
}

function normalizeRequirements(value) {
  if (Array.isArray(value)) return normalizeStringList(value, 20, 300);
  return normalizeStringList(
    String(value || "").replace(/\r\n?/g, "\n").split("\n").flatMap((line) => line.split(/[；;]/u)),
    20,
    300
  );
}

function elapsedMs(startedAt, completedAt) {
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
}

module.exports = {
  buildIndustryResearchPlanPrompt,
  createIndustryResearchPlanService,
  normalizeRequirements
};
