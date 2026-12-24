"use strict";

const { Result } = require("../shared/result.js");
const { createMeetingSumDataVerificationService } = require("./meeting-sum-data-verification-service.js");
const { createMeetingSumEvidenceService } = require("./meeting-sum-evidence-service.js");
const { createMeetingSumPipeline } = require("./meeting-sum-pipeline.js");
const { createMeetingSumQualityGateService } = require("./meeting-sum-quality-gate-service.js");
const { createMeetingSumQualityRepairRunner } = require("./meeting-sum-quality-repair-runner.js");
const { createMeetingSumRemediationService } = require("./meeting-sum-remediation-service.js");
const { createMeetingSumReportBuilderService } = require("./meeting-sum-report-builder-service.js");
const { createMeetingSumResearchPlanService } = require("./meeting-sum-research-plan-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");

function createMeetingSumService({
  documentSourceService,
  modelService,
  materialDigestService,
  researchService,
  agenticResearchService = null,
  repository,
  researchPlanService = createMeetingSumResearchPlanService(),
  evidenceService = createMeetingSumEvidenceService(),
  dataVerificationService = createMeetingSumDataVerificationService(),
  reportBuilder = createMeetingSumReportBuilderService(),
  qualityGate = createMeetingSumQualityGateService(),
  remediationService = createMeetingSumRemediationService(),
  qualityRepairRunner = null,
  auditService = null,
  logger = null,
  now = () => new Date().toISOString()
} = {}) {
  requireMethod(documentSourceService, "extract", "documentSourceService");
  requireMethod(modelService, "analyzeDocument", "modelService");
  requireMethod(modelService, "analyzeResearch", "modelService");
  requireMethod(modelService, "synthesizeReport", "modelService");
  requireMethod(materialDigestService, "extract", "materialDigestService");
  requireMethod(researchService, "research", "researchService");
  requireMethod(repository, "save", "repository");
  const repairRunner = qualityRepairRunner || createMeetingSumQualityRepairRunner({
    qualityGate,
    remediationService
  });
  const pipeline = createMeetingSumPipeline({
    documentSourceService,
    modelService,
    materialDigestService,
    researchService,
    agenticResearchService,
    repository,
    researchPlanService,
    evidenceService,
    dataVerificationService,
    reportBuilder,
    qualityRepairRunner: repairRunner,
    logger,
    now
  });

  async function generate(input = {}, context = {}) {
    await recordAudit(auditService, "meeting_sum.generate_started", {
      requestId: input.requestId || "",
      filename: input.filename || input.file?.filename || "",
      requestedBy: input.requestedBy || ""
    });
    const taskId = String(input.requestId || input.filename || input.file?.filename || "meeting-sum");
    const state = await pipeline.execute({
      input,
      now,
      jobId: taskId,
      signal: context.signal,
      onProgress: context.onProgress,
      checkpoint: context.checkpoint,
      checkpointData: context.checkpointData,
      modelResultCheckpointLimits: { maxUnits: 64, maxBytes: 4 * 1024 * 1024 },
      checkpointIdentity: {
        taskId,
        inputRevision: buildPipelineInputRevision(input),
        modelRevision: String(context.modelRevision || "unconfigured"),
        promptVersion: String(context.promptVersion || "meeting-sum-prompts-v1"),
        maxQualityRepairAttempts: context.maxQualityRepairAttempts || 2,
        maxResearchQueries: context.maxResearchQueries || 12
      }
    });
    const result = state.result || Result.fail(state.error || "meeting-sum pipeline did not produce a result", {
      failedStep: state.failedStep,
      report: state.report
    });
    await recordAudit(auditService, result.ok ? "meeting_sum.generate_completed" : "meeting_sum.generate_failed", {
      requestId: state.request?.requestId || input.requestId || "",
      reportId: state.report?.id || "",
      status: state.report?.status || "",
      failedStep: state.failedStep || "",
      error: result.ok ? "" : result.error
    });
    return result;
  }

  return { generate };
}

function requireMethod(value, method, name) {
  if (typeof value?.[method] !== "function") {
    throw new Error(`meeting-sum ${name}.${method} is required`);
  }
}

async function recordAudit(service, type, detail) {
  if (typeof service === "function") return service(type, detail);
  return service?.record?.(type, detail);
}

module.exports = { createMeetingSumService };
