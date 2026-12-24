"use strict";

const { Result } = require("../shared/result.js");
const { createAuditedService } = require("../shared/service-decorators.js");
const { createMeetingPrepBriefBuilderService } = require("./meeting-prep-brief-builder-service.js");
const { createMeetingPrepEvidenceService } = require("./meeting-prep-evidence-service.js");
const {
  createMeetingPrepPersonClaimAuditService
} = require("./meeting-prep-person-claim-audit-service.js");
const { createMeetingPrepPipeline } = require("./meeting-prep-pipeline.js");
const { createMeetingPrepQualityGateService } = require("./meeting-prep-quality-gate-service.js");
const {
  createMeetingPrepQualityRemediationService
} = require("./meeting-prep-quality-remediation-service.js");
const {
  createMeetingPrepQualityRepairRunner
} = require("./meeting-prep-quality-repair-runner.js");
const { createMeetingPrepResearchPlanService } = require("./meeting-prep-research-plan-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");

function createMeetingPrepService(deps = {}) {
  const now = deps.now || (() => new Date().toISOString());
  assertPort(deps.knowledgeSource, "knowledgeSource", "load");
  assertPort(deps.repository, "repository", "save");
  const qualityGate = deps.qualityGate || createMeetingPrepQualityGateService();
  const qualityRemediation = deps.qualityRemediation || createMeetingPrepQualityRemediationService({
    modelService: deps.synthesizer
  });
  const pipeline = createMeetingPrepPipeline({
    ...deps,
    now,
    planService: deps.planService || createMeetingPrepResearchPlanService({ now }),
    evidenceService: deps.evidenceService || createMeetingPrepEvidenceService({ now }),
    briefBuilder: deps.briefBuilder || createMeetingPrepBriefBuilderService({ now }),
    qualityGate,
    personClaimAuditor: deps.personClaimAuditor || createMeetingPrepPersonClaimAuditService({
      modelService: deps.synthesizer
    }),
    qualityRemediation,
    qualityRepairRunner: deps.qualityRepairRunner || createMeetingPrepQualityRepairRunner({
      qualityGate,
      qualityRemediation,
      maxAttempts: deps.qualityRepairMaxAttempts
    }),
    researchProviders: deps.researchProviders || {}
  });

  async function generate(input = {}, options = {}) {
    const taskId = String(input.requestId || input.companyId || input.companyName || "meeting-prep");
    const context = await pipeline.execute({
      input,
      now,
      jobId: taskId,
      signal: options.signal,
      checkpoint: options.checkpoint,
      checkpointData: options.checkpointData,
      modelResultCheckpointLimits: { maxUnits: 32, maxBytes: 2 * 1024 * 1024 },
      onProgress: options.onProgress,
      checkpointIdentity: {
        taskId,
        inputRevision: buildPipelineInputRevision(input),
        modelRevision: String(options.modelRevision || deps.modelRevision || "unconfigured"),
        promptVersion: String(options.promptVersion || deps.promptVersion || "meeting-prep-prompts-v1"),
        maxQualityRepairAttempts: deps.qualityRepairMaxAttempts || 2,
        maxResearchRounds: deps.maxResearchRounds || 3
      }
    });
    if (context.result) return context.result;
    const error = context.errorObject;
    const aborted = isAbortLike(error || context.error);
    return Result.fail(context.error || "Meeting prep pipeline did not produce a result", {
      failedStep: context.failedStep || context.currentStep || "",
      aborted,
      retryable: aborted
    });
  }

  const service = {
    generate,
    getLatest: (id) => deps.repository.getLatest?.(id),
    listByCompany: (companyId, options) => deps.repository.listByCompany?.(companyId, options)
  };
  if (!deps.auditService) return service;
  return createAuditedService(service, {
    auditService: deps.auditService,
    auditMap: {
      generate: {
        eventType: "meeting_prep.generate",
        detail: ({ args, result }) => ({
          companyId: args[0]?.companyId || "",
          companyName: args[0]?.companyName || "",
          purpose: args[0]?.purpose || "intro",
          briefId: result?.brief?.id || "",
          version: result?.version || 0
        })
      }
    }
  });
}

function isAbortLike(error) {
  return error?.name === "AbortError"
    || /aborted|abort|任务已终止/i.test(String(error?.message || error || ""));
}

function assertPort(port, name, method) {
  if (typeof port?.[method] !== "function") throw new Error(`meeting-prep ${name}.${method} is required`);
}

module.exports = { createMeetingPrepService };
