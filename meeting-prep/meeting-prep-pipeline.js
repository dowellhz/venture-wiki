"use strict";

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { normalizeMeetingPrepRequest, validateMeetingPrepRequest } = require("./meeting-prep-contract.js");
const { assessPaperAttribution } = require("./meeting-prep-paper-attribution-service.js");
const { AuditPersonClaimsStep } = require("./meeting-prep-person-claim-audit-step.js");
const { isUserSupplementalSourceType } = require("./meeting-prep-supplemental-material.js");
const {
  checkpointMeetingPrepFailure,
  checkpointMeetingPrepStage,
  restoreMeetingPrepStage
} = require("./meeting-prep-resource-checkpoint-service.js");
const {
  BuildBriefStep,
  PersistBestDraftStep,
  PersistBriefStep,
  QualityGateStep
} = require("./meeting-prep-output-pipeline-steps.js");

class ValidateRequestStep extends PipelineStep {
  constructor(deps) {
    super("validate-request");
    this.now = deps.now;
  }
  async process(context) {
    const request = normalizeMeetingPrepRequest(context.input, { now: this.now });
    const errors = validateMeetingPrepRequest(request);
    return errors.length
      ? { ...context, request, shouldStop: true, result: Result.fail(errors.join("; ")) }
      : { ...context, request };
  }
}

class LoadInternalKnowledgeStep extends PipelineStep {
  constructor(deps) {
    super("load-internal-knowledge");
    this.knowledgeSource = deps.knowledgeSource;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "internal-knowledge-loaded");
    if (restored) return { ...context, ...restored };
    const internalKnowledge = await this.knowledgeSource.load(context.request);
    if (!internalKnowledge?.company) {
      return { ...context, shouldStop: true, result: Result.fail("Research subject could not be initialized") };
    }
    await checkpointMeetingPrepStage(context, "internal-knowledge-loaded", { internalKnowledge });
    return { ...context, internalKnowledge };
  }
}

class LoadPriorResearchStep extends PipelineStep {
  constructor(deps) {
    super("load-prior-research");
    this.repository = deps.repository;
    this.logger = deps.logger;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "prior-research-loaded");
    if (restored) return { ...context, ...restored };
    if (typeof this.repository?.findRelated !== "function") {
      return { ...context, priorResearch: [] };
    }
    try {
      const priorResearch = await this.repository.findRelated(context.request, { limit: 3 });
      const normalized = Array.isArray(priorResearch) ? priorResearch : [];
      await checkpointMeetingPrepStage(context, "prior-research-loaded", { priorResearch: normalized });
      return { ...context, priorResearch: normalized };
    } catch (error) {
      this.logger?.warn?.("meeting-prep prior research lookup degraded", { error });
      return { ...context, priorResearch: [] };
    }
  }
}

class BuildResearchPlanStep extends PipelineStep {
  constructor(deps) {
    super("build-research-plan");
    this.planService = deps.planService;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "research-plan-built");
    if (restored) return { ...context, ...restored };
    const researchPlan = this.planService.buildPlan(context);
    const loadFailures = (context.internalKnowledge.loadFailures || []).map((item) => ({
      domain: item.domain,
      severity: "warn",
      reason: item.reason
    }));
    const gaps = [...researchPlan.gaps, ...loadFailures];
    await checkpointMeetingPrepStage(context, "research-plan-built", { researchPlan, gaps });
    return { ...context, researchPlan, gaps };
  }
}

class CollectResearchResourcesStep extends PipelineStep {
  constructor(deps) {
    super("collect-research-resources");
    this.resourceCollector = deps.resourceCollector;
    this.logger = deps.logger;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "resources-collected");
    const restoredBundle = restored?.resourceBundle;
    if (restoredBundle) {
      reportProgress(context, {
        stage: "resource-collection",
        stageIndex: 1,
        status: "restored",
        message: `已恢复公开研究资源：${restoredBundle.queries?.length || 0} 个检索词，${restoredBundle.resources?.length || 0} 个有效页面。`
      });
      return { ...context, resourceBundle: restoredBundle };
    }
    reportProgress(context, {
      stage: "resource-collection",
      stageIndex: 1,
      status: "running",
      message: "正在按公司、人物和技术主题收集公开研究资源。"
    });
    if (!this.resourceCollector?.isEnabled?.()) {
      reportProgress(context, {
        stage: "resource-collection",
        stageIndex: 1,
        status: "skipped",
        message: "公开资源搜索未启用，使用现有知识继续研究。"
      });
      return { ...context, resourceBundle: emptyResourceBundle() };
    }
    const result = await this.resourceCollector.collect(context);
    if (result?.ok) {
      await checkpointMeetingPrepStage(context, "resources-collected", { resourceBundle: result.value });
      reportProgress(context, {
        stage: "resource-collection",
        stageIndex: 1,
        status: "completed",
        message: `资源收集完成：${result.value.queries?.length || 0} 个检索词，${result.value.resources?.length || 0} 个有效页面。`,
        detail: `queries=${result.value.queries?.length || 0} resources=${result.value.resources?.length || 0}`
      });
      return { ...context, resourceBundle: result.value };
    }
    const error = result?.error || "会前研究资源收集失败";
    reportProgress(context, {
      stage: "resource-collection",
      stageIndex: 1,
      status: "degraded",
      message: `资源收集降级：${error}`
    });
    this.logger?.warn?.("meeting-prep resource collection degraded", { error });
    return {
      ...context,
      resourceBundle: emptyResourceBundle(),
      gaps: [...context.gaps, { domain: "resourceDiscovery", severity: "warn", reason: error }]
    };
  }
}

class RunResearchStep extends PipelineStep {
  constructor(deps) {
    super("run-research");
    this.providers = deps.researchProviders;
    this.deepResearchService = deps.deepResearchService;
    this.personEvidenceReconciler = deps.personEvidenceReconciler;
    this.logger = deps.logger;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "research-completed");
    if (restored) return { ...context, ...restored };
    if (this.deepResearchService?.isEnabled?.()) {
      reportProgress(context, {
        stage: "deep-research",
        stageIndex: 2,
        status: "running",
        message: "资源包已提交 ODR，正在启动多轮深度研究。"
      });
    }
    const deepResearch = await runDeepResearch(this.deepResearchService, context, this.logger);
    if (deepResearch?.ok) {
      const resourceBundle = await reconcilePersonEvidence(
        this.personEvidenceReconciler,
        context,
        deepResearch.value,
        this.logger
      );
      const research = {
        ...context.internalKnowledge,
        discoveredResources: resourceBundle,
        personEvidence: resourceBundle.personEvidence,
        priorResearch: context.priorResearch,
        userMaterials: buildUserMaterialResearch(context.request.supplementalMaterials),
        deepResearch: deepResearch.value
      };
      research.papers = attributePapers(research.papers, research.leadership, research.company);
      const artifacts = { resourceBundle, research, researchMode: "agentic", gaps: context.gaps };
      await checkpointMeetingPrepStage(context, "research-completed", artifacts);
      return { ...context, ...artifacts };
    }
    const targets = context.researchPlan.domains.filter((domain) => domain.shouldResearch);
    const outcomes = await Promise.all(targets.map((domain) => runProvider(
      domain, this.providers[domain.key], context, this.logger
    )));
    const research = {
      ...context.internalKnowledge,
      discoveredResources: context.resourceBundle,
      personEvidence: context.resourceBundle.personEvidence,
      priorResearch: context.priorResearch,
      userMaterials: buildUserMaterialResearch(context.request.supplementalMaterials)
    };
    const gaps = [...context.gaps];
    for (const outcome of outcomes) {
      if (outcome.ok) research[outcome.domain] = outcome.value;
      else gaps.push({ domain: outcome.domain, severity: "warn", reason: outcome.error });
    }
    if (deepResearch?.error) {
      gaps.push({ domain: "deepResearch", severity: "warn", reason: deepResearch.error });
    }
    research.papers = attributePapers(research.papers, research.leadership, research.company);
    const artifacts = { research, researchMode: "domain-fallback", gaps };
    await checkpointMeetingPrepStage(context, "research-completed", artifacts);
    return { ...context, ...artifacts };
  }
}

function buildUserMaterialResearch(materials = []) {
  const documents = Array.isArray(materials) ? materials : [];
  return {
    documents,
    sources: documents.map((material) => ({
      id: material.id,
      url: material.path || "",
      title: material.filename,
      publisher: "飞书用户上传",
      sourceType: isUserSupplementalSourceType(material.sourceType)
        ? material.sourceType
        : "user_document"
    })),
    claims: []
  };
}

class NormalizeEvidenceStep extends PipelineStep {
  constructor(deps) {
    super("normalize-evidence");
    this.evidenceService = deps.evidenceService;
  }
  async process(context) {
    const restored = restoreMeetingPrepStage(context, "evidence-normalized");
    if (restored) return { ...context, ...restored };
    const evidenceArtifact = this.evidenceService.normalizeResearchBundle(context.research, {
      inputRevision: context.checkpointIdentity?.inputRevision || "",
      subject: {
        kind: context.request?.companyId ? "company" : "meeting-subject",
        id: context.request?.companyId || undefined,
        name: context.request?.subjectName || context.request?.companyName || undefined
      },
      strategy: context.researchMode === "agentic" ? "agentic-research" : "domain-fallback",
      promptVersion: context.checkpointIdentity?.promptVersion || "",
      modelRevision: context.checkpointIdentity?.modelRevision || "",
      providers: context.researchMode === "agentic"
        ? ["open-deep-research"]
        : Object.keys(this.evidenceService ? context.research || {} : {}),
      gaps: (context.gaps || []).map((gap) => gap.reason || gap.domain).filter(Boolean)
    });
    const evidence = evidenceArtifact.bundle;
    const evidenceArtifactRef = evidenceArtifact.artifactRef;
    reportProgress(context, {
      stage: "evidence-normalization",
      stageIndex: 3,
      status: "completed",
      message: `证据整理完成：${evidence.sources.length} 个来源，${evidence.claims.length} 条结构化结论。`
    });
    await checkpointMeetingPrepStage(context, "evidence-normalized", { evidence, evidenceArtifactRef });
    return { ...context, evidence, evidenceArtifactRef };
  }
}

function createMeetingPrepPipeline(deps) {
  return new Pipeline([
    new ValidateRequestStep(deps),
    new LoadInternalKnowledgeStep(deps),
    new LoadPriorResearchStep(deps),
    new BuildResearchPlanStep(deps),
    new CollectResearchResourcesStep(deps),
    new RunResearchStep(deps),
    new NormalizeEvidenceStep(deps),
    new BuildBriefStep(deps),
    new AuditPersonClaimsStep(deps),
    new PersistBestDraftStep(deps),
    new QualityGateStep(deps),
    new PersistBriefStep(deps)
  ], {
    catchErrors: true,
    onStepError: async ({ step, context, error }) => {
      deps.logger?.error?.("meeting-prep pipeline failed", { step, error });
      await checkpointMeetingPrepFailure(context, error, { nextStep: step }).catch(() => {});
    }
  });
}

function emptyResourceBundle() {
  return {
    queries: [],
    resources: [],
    sources: [],
    claims: [],
    coverage: { seeds: [], coveredSeeds: [], uncoveredSeeds: [] },
    collectedAt: ""
  };
}

function reportProgress(context, progress) {
  context.onProgress?.(progress);
}

async function runProvider(domain, provider, context, logger) {
  if (typeof provider?.research !== "function") {
    return { ok: false, domain: domain.key, error: `${domain.key} research provider is unavailable` };
  }
  try {
    const value = await provider.research({
      request: context.request,
      internalKnowledge: context.internalKnowledge,
      plan: domain,
      signal: context.signal
    });
    return value?.ok === false
      ? { ok: false, domain: domain.key, error: value.error || `${domain.key} research failed` }
      : { ok: true, domain: domain.key, value: value?.value || value };
  } catch (error) {
    logger?.warn?.("meeting-prep research degraded", { domain: domain.key, error });
    return { ok: false, domain: domain.key, error: error.message || String(error) };
  }
}

async function runDeepResearch(service, context, logger) {
  if (!service?.isEnabled?.()) return null;
  const result = await service.research(context);
  if (result?.ok) return result;
  logger?.warn?.("meeting-prep deep research degraded", { error: result?.error || "unknown error" });
  return { ok: false, error: result?.error || "Open Deep Research failed" };
}

async function reconcilePersonEvidence(service, context, deepResearch, logger) {
  if (!service?.isEnabled?.()) return context.resourceBundle;
  const result = await service.reconcile(context, deepResearch);
  if (result?.ok) return result.value;
  logger?.warn?.("meeting-prep ODR person evidence reconciliation degraded", {
    error: result?.error || "unknown error"
  });
  return context.resourceBundle;
}

function attributePapers(papers, people, company) {
  return (Array.isArray(papers) ? papers : []).map((paper) => ({
    ...paper,
    attribution: assessPaperAttribution(paper, Array.isArray(people) ? people : [], company || {})
  }));
}

module.exports = { PersistBestDraftStep, QualityGateStep, createMeetingPrepPipeline };
