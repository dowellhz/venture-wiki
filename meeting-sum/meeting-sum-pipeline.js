"use strict";

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const {
  normalizeCoverage,
  normalizeMeetingSumRequest,
  normalizeSource,
  validateMeetingSumRequest
} = require("./meeting-sum-contract.js");
const { AnalyzeDocumentStep } = require("./meeting-sum-document-analysis-step.js");
const { createMeetingSumModelContext } = require("./meeting-sum-model-context.js");
const {
  checkpointMeetingSumFailure,
  checkpointMeetingSumStage,
  restoreMeetingSumStage
} = require("./meeting-sum-checkpoint-service.js");
const {
  PersistBestDraftStep,
  PersistReportStep,
  QualityGateStep,
  SynthesizeReportStep
} = require("./meeting-sum-output-pipeline-steps.js");

class ValidateRequestStep extends PipelineStep {
  constructor(deps) {
    super("validate-request");
    this.now = deps.now;
  }

  async process(context) {
    const request = normalizeMeetingSumRequest(context.input, { now: this.now });
    const errors = validateMeetingSumRequest(request);
    return errors.length
      ? stop(context, Result.fail(errors.join("; ")), { request })
      : { ...context, request };
  }
}

class ExtractDocumentStep extends PipelineStep {
  constructor(deps) {
    super("extract-document");
    this.documentSourceService = deps.documentSourceService;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "document-extracted");
    if (restored) return { ...context, ...restored };
    progress(context, "extract-document", "正在解析会议 PDF。");
    const result = await this.documentSourceService.extract(context.request);
    if (!result.ok) return stop(context, result);
    await checkpointMeetingSumStage(context, "document-extracted", { document: result.document });
    return { ...context, document: result.document };
  }
}

class ParseRequestStep extends PipelineStep {
  constructor(deps) {
    super("parse-request");
    this.modelService = deps.modelService;
    this.logger = deps.logger;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "research-plan-built");
    if (restored) return { ...context, ...restored };
    if (typeof this.modelService.parseRequest !== "function") return context;
    if (!context.request.instructions && !context.request.focusTopics?.length) return context;
    progress(context, "parse-request", "正在识别目标公司和研究重点。");
    const result = await this.modelService.parseRequest(context.request, createMeetingSumModelContext(context));
    if (result.ok) return { ...context, request: result.request };
    this.logger?.warn?.("meeting-sum request parsing degraded", { error: result.error });
    return context;
  }
}

class BuildResearchPlanStep extends PipelineStep {
  constructor(deps) {
    super("build-research-plan");
    this.researchPlanService = deps.researchPlanService;
  }

  async process(context) {
    const researchPlan = this.researchPlanService.buildPlan({
      identity: context.documentAnalysis.identity,
      technologies: context.documentAnalysis.technologies,
      request: context.request
    });
    await checkpointMeetingSumStage(context, "research-plan-built", { researchPlan });
    return { ...context, researchPlan };
  }
}

class RunResearchStep extends PipelineStep {
  constructor(deps) {
    super("run-research");
    this.researchService = deps.researchService;
    this.logger = deps.logger;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "research-completed");
    if (restored) return { ...context, ...restored };
    if (!context.researchPlan.queries.length) {
      const research = emptyResearch(context.researchPlan);
      await checkpointMeetingSumStage(context, "research-completed", { research });
      return { ...context, research };
    }
    progress(context, "run-research", "正在核实公司资料并研究核心技术。");
    const result = await this.researchService.research({
      identity: context.documentAnalysis.identity,
      plan: context.researchPlan,
      signal: context.signal
    });
    if (result.ok) {
      await checkpointMeetingSumStage(context, "research-completed", { research: result });
      return { ...context, research: result };
    }
    this.logger?.warn?.("meeting-sum internet research degraded", { error: result.error });
    const research = {
        ...emptyResearch(context.researchPlan),
        coverage: failedResearchCoverage(context.researchPlan, result.error),
        failures: [{ error: result.error || "internet research failed" }]
    };
    await checkpointMeetingSumStage(context, "research-completed", { research });
    return { ...context, research };
  }
}

class RunAgenticResearchStep extends PipelineStep {
  constructor(deps) {
    super("run-agentic-research");
    this.agenticResearchService = deps.agenticResearchService;
    this.logger = deps.logger;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "agentic-research-completed");
    if (restored) return { ...context, ...restored };
    if (!this.agenticResearchService?.isEnabled?.()) {
      const agenticResearch = emptyAgenticResearch("agentic research is unavailable");
      await checkpointMeetingSumStage(context, "agentic-research-completed", { agenticResearch });
      return { ...context, agenticResearch };
    }
    progress(context, "agentic-research", "AI 已完成材料抽取，正在用 agentic search 逐条核实公司与技术声明。");
    const result = await this.agenticResearchService.research({
      request: context.request,
      document: context.document,
      documentAnalysis: context.documentAnalysis,
      researchPlan: context.researchPlan,
      research: context.research,
      signal: context.signal,
      checkpoint: context.checkpoint,
      checkpointData: context.checkpointData,
      onProgress: context.onProgress
    });
    if (!result.ok) {
      this.logger?.warn?.("meeting-sum agentic research degraded", { error: result.error });
      const artifacts = {
        agenticResearch: emptyAgenticResearch(result.error),
        research: {
          ...context.research,
          failures: [
            ...(context.research.failures || []),
            { kind: "agentic_research", error: result.error || "agentic research failed" }
          ]
        }
      };
      await checkpointMeetingSumStage(context, "agentic-research-completed", artifacts);
      return {
        ...context,
        ...artifacts
      };
    }
    const agentic = result.value || {};
    const pages = mergeResearchPages(context.research.pages, agentic.pages);
    const artifacts = {
      agenticResearch: agentic,
      research: {
        ...context.research,
        pages,
        sources: pages.map((page) => normalizeSource(page)),
        agentic
      }
    };
    await checkpointMeetingSumStage(context, "agentic-research-completed", artifacts);
    return {
      ...context,
      ...artifacts
    };
  }
}

class AnalyzeResearchStep extends PipelineStep {
  constructor(deps) {
    super("analyze-research");
    this.modelService = deps.modelService;
    this.logger = deps.logger;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "research-analyzed");
    if (restored) return { ...context, ...restored };
    if (!context.research.pages.length) {
      const researchAnalysis = { sources: context.research.sources, claims: [] };
      await checkpointMeetingSumStage(context, "research-analyzed", { researchAnalysis });
      return { ...context, researchAnalysis };
    }
    const result = await this.modelService.analyzeResearch({
      identity: context.documentAnalysis.identity,
      materialClaims: context.documentAnalysis.claims,
      technologies: context.documentAnalysis.technologies,
      pages: context.research.pages
    }, createMeetingSumModelContext(context));
    if (result.ok) {
      const identity = result.analysis.identity || context.documentAnalysis.identity;
      const artifacts = {
        documentAnalysis: { ...context.documentAnalysis, identity },
        researchAnalysis: result.analysis
      };
      await checkpointMeetingSumStage(context, "research-analyzed", artifacts);
      return {
        ...context,
        ...artifacts
      };
    }
    this.logger?.warn?.("meeting-sum source audit degraded", { error: result.error });
    const artifacts = {
      researchAnalysis: {
        sources: context.research.sources,
        claims: [],
        analysisFailure: result.error || "source audit failed"
      },
      research: {
        ...context.research,
        coverage: context.research.coverage.map((coverage) => ({
          ...coverage,
          status: coverage.status === "covered" ? "search_failed" : coverage.status,
          reason: coverage.status === "covered"
            ? "已抓取网页，但外部资料审校失败，未写入事实。"
            : coverage.reason
        }))
      }
    };
    await checkpointMeetingSumStage(context, "research-analyzed", artifacts);
    return {
      ...context,
      ...artifacts
    };
  }
}

class NormalizeEvidenceStep extends PipelineStep {
  constructor(deps) {
    super("normalize-evidence");
    this.evidenceService = deps.evidenceService;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "evidence-normalized");
    if (restored) return { ...context, ...restored };
    const evidence = this.evidenceService.normalizeBundle({
      document: context.document,
      documentAnalysis: context.documentAnalysis,
      research: context.research,
      researchAnalysis: context.researchAnalysis
    });
    await checkpointMeetingSumStage(context, "evidence-normalized", { evidence });
    return { ...context, evidence };
  }
}

class VerifyDataStep extends PipelineStep {
  constructor(deps) {
    super("verify-data");
    this.dataVerificationService = deps.dataVerificationService;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "data-verified");
    if (restored) return { ...context, ...restored };
    const verification = this.dataVerificationService.verify(context.evidence);
    await checkpointMeetingSumStage(context, "data-verified", { verification });
    return { ...context, verification };
  }
}

function createMeetingSumPipeline(deps) {
  return new Pipeline([
    new ValidateRequestStep(deps),
    new ParseRequestStep(deps),
    new ExtractDocumentStep(deps),
    new AnalyzeDocumentStep(deps),
    new BuildResearchPlanStep(deps),
    new RunResearchStep(deps),
    new RunAgenticResearchStep(deps),
    new AnalyzeResearchStep(deps),
    new NormalizeEvidenceStep(deps),
    new VerifyDataStep(deps),
    new SynthesizeReportStep(deps),
    new PersistBestDraftStep(deps),
    new QualityGateStep(deps),
    new PersistReportStep(deps)
  ], {
    catchErrors: true,
    onStepError: async ({ step, context, error }) => {
      deps.logger?.error?.("meeting-sum pipeline failed", { step, error });
      await checkpointMeetingSumFailure(context, error, { nextStep: step }).catch(() => {});
    }
  });
}

function emptyAgenticResearch(error = "") {
  return {
    skipped: true,
    error: String(error || ""),
    report: "",
    pages: [],
    sources: [],
    threadId: "",
    discoveredSourceCount: 0,
    hydratedSourceCount: 0
  };
}

function mergeResearchPages(...groups) {
  const byUrl = new Map();
  for (const page of groups.flatMap((items) => Array.isArray(items) ? items : [])) {
    const key = String(page?.url || page?.id || "").trim();
    if (!key) continue;
    const current = byUrl.get(key);
    if (!current || researchPageStrength(page) > researchPageStrength(current)) byUrl.set(key, page);
  }
  return [...byUrl.values()];
}

function researchPageStrength(page = {}) {
  return (
    (page.bodyAvailable ? 4 : 0)
    + Math.min(3, Math.floor(String(page.text || "").length / 2000))
    + (page.title ? 1 : 0)
  );
}

function emptyResearch(plan = {}) {
  return {
    ok: true,
    pages: [],
    sources: [],
    coverage: (plan.gaps || []).map((gap) => normalizeCoverage({
      domain: gap.domain,
      status: "search_failed",
      reason: gap.reason
    })),
    attempts: [],
    failures: []
  };
}

function failedResearchCoverage(plan = {}, error = "") {
  return [...new Set((plan.queries || []).map((query) => query.section))].map((domain) => normalizeCoverage({
    domain,
    status: "search_failed",
    attemptedQueries: (plan.queries || []).filter((query) => query.section === domain).map((query) => query.query),
    reason: error || "互联网研究服务不可用。"
  }));
}

function progress(context, stage, message) {
  context.onProgress?.({ stage, message });
}

function stop(context, result, patch = {}) {
  return { ...context, ...patch, result, shouldStop: true };
}

module.exports = {
  AnalyzeDocumentStep,
  AnalyzeResearchStep,
  BuildResearchPlanStep,
  ExtractDocumentStep,
  NormalizeEvidenceStep,
  PersistBestDraftStep,
  PersistReportStep,
  ParseRequestStep,
  QualityGateStep,
  RunAgenticResearchStep,
  RunResearchStep,
  SynthesizeReportStep,
  ValidateRequestStep,
  VerifyDataStep,
  createMeetingSumPipeline,
  failedResearchCoverage,
  mergeResearchPages
};
