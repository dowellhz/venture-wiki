"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { transitionMeetingSumReport } = require("./meeting-sum-state-machine.js");
const { createMeetingSumModelContext } = require("./meeting-sum-model-context.js");
const {
  checkpointMeetingSumFailure,
  checkpointMeetingSumStage,
  restoreMeetingSumStage
} = require("./meeting-sum-checkpoint-service.js");

class SynthesizeReportStep extends PipelineStep {
  constructor(deps) {
    super("synthesize-report");
    this.modelService = deps.modelService;
    this.reportBuilder = deps.reportBuilder;
    this.logger = deps.logger;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "report-synthesized");
    if (restored) return { ...context, ...restored };
    context.onProgress?.({ stage: "synthesize-report", message: "正在生成可追溯的公司概要。" });
    const synthesis = await this.modelService.synthesizeReport({
      identity: context.documentAnalysis.identity,
      claims: context.verification.claims,
      coverage: context.evidence.coverage
    }, createMeetingSumModelContext(context));
    if (!synthesis.ok) {
      this.logger?.warn?.("meeting-sum synthesis degraded to deterministic report", { error: synthesis.error });
    }
    const report = this.reportBuilder.build({
      request: context.request,
      document: context.document,
      identity: context.documentAnalysis.identity,
      evidence: context.evidence,
      verification: context.verification,
      synthesizedSections: synthesis.ok ? synthesis.sections : null,
      materialDigest: context.materialDigest,
      researchTrace: buildResearchTrace(context)
    });
    const artifacts = { report, synthesisWarning: synthesis.ok ? "" : synthesis.error };
    await checkpointMeetingSumStage(context, "report-synthesized", artifacts);
    return { ...context, ...artifacts };
  }
}

class PersistBestDraftStep extends PipelineStep {
  constructor(deps) {
    super("persist-best-draft");
    this.repository = deps.repository;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "best-draft-persisted");
    if (restored?.bestDraftVersion) return { ...context, ...restored };
    const draft = {
      ...context.report,
      status: "processing",
      recovery: { stage: "quality-gate", retryable: true }
    };
    const saved = await saveReport(this.repository, draft);
    if (!saved.ok) {
      await checkpointMeetingSumFailure(context, saved.error, { nextStep: "best-draft-persisted" });
      return stop(context, saved, { report: draft, contentRetained: false });
    }
    const artifacts = { report: draft, bestDraftVersion: saved.version };
    await checkpointMeetingSumStage(context, "best-draft-persisted", artifacts);
    return { ...context, ...artifacts };
  }
}

class QualityGateStep extends PipelineStep {
  constructor(deps) {
    super("quality-gate");
    this.qualityRepairRunner = deps.qualityRepairRunner;
    this.repository = deps.repository;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "quality-completed");
    if (restored) return { ...context, ...restored };
    let repaired;
    try {
      repaired = await this.qualityRepairRunner.run(context, context.report);
    } catch (error) {
      return retainFailure(this.repository, context, error);
    }
    if (!repaired.ok) return retainFailure(this.repository, context, repaired.error);
    let report = transitionMeetingSumReport(
      repaired.report,
      repaired.quality.passed ? "generate" : "request_review"
    );
    if (repaired.quality.passed) report = transitionMeetingSumReport(report, "publish");
    report = { ...report, quality: repaired.quality, remediationAttempts: repaired.attempts };
    const artifacts = { report, quality: repaired.quality };
    await checkpointMeetingSumStage(context, "quality-completed", artifacts);
    return { ...context, ...artifacts };
  }
}

class PersistReportStep extends PipelineStep {
  constructor(deps) {
    super("persist-report");
    this.repository = deps.repository;
  }

  async process(context) {
    const saved = await this.repository.save(context.report);
    if (!saved?.ok) {
      return stop(context, Result.fail(saved?.error || "meeting-sum persistence failed"), {
        report: context.report
      });
    }
    const report = { ...context.report, version: Number(saved.version || 1) };
    await checkpointMeetingSumStage(context, "completed", { report, version: report.version }, { nextStep: "" });
    return {
      ...context,
      report,
      result: Result.ok({
        report,
        reportId: report.id,
        version: report.version,
        status: report.status
      })
    };
  }
}

function buildResearchTrace(context) {
  return {
    queryCount: context.researchPlan.queries.length,
    attempts: context.research.attempts,
    failures: context.research.failures,
    materialExtraction: context.documentAnalysis.coverageAudit,
    materialDigest: context.materialDigest?.extraction,
    agentic: {
      enabled: Boolean(context.agenticResearch && !context.agenticResearch.skipped),
      threadId: context.agenticResearch?.threadId || "",
      discoveredSourceCount: Number(context.agenticResearch?.discoveredSourceCount || 0),
      hydratedSourceCount: Number(context.agenticResearch?.hydratedSourceCount || 0),
      completion: context.agenticResearch?.completion || {}
    }
  };
}

async function saveReport(repository, report) {
  try {
    const saved = await repository?.save?.(report);
    return saved?.ok
      ? Result.ok({ version: Number(saved.version || 1) })
      : Result.fail(saved?.error || "meeting-sum persistence failed");
  } catch (error) {
    return Result.fail(error);
  }
}

async function retainFailure(repository, context, error) {
  const report = transitionMeetingSumReport(context.report, "retry_later");
  const retained = await saveReport(repository, report);
  await checkpointMeetingSumFailure(context, error, { nextStep: "quality-completed" });
  return stop(context, Result.fail(error || "meeting-sum quality repair failed", {
    report,
    version: retained.version || context.bestDraftVersion || 0,
    contentRetained: Boolean(retained.ok || context.bestDraftVersion)
  }), { report });
}

function stop(context, result, patch = {}) {
  return { ...context, ...patch, result, shouldStop: true };
}

module.exports = { PersistBestDraftStep, PersistReportStep, QualityGateStep, SynthesizeReportStep };
