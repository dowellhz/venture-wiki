"use strict";

const { serviceWait, MAX_PROBES } = require("../shared/radar-service-recovery.js");
const { radarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");

const NORMAL = "financing_candidate_semantic_normalization";
const RECOVERY = "financing_candidate_semantic_service_recovery";

function legacyOutage(semantic) {
  return semantic.reason === "ai-call-failed" && !semantic.serviceWait && !semantic.failureClass
    && (!semantic.budgetWait || ["MODEL_OPERATION_BUDGET_EXHAUSTED", "MODEL_BUDGET_EXHAUSTED"].includes(semantic.budgetWait.code))
    && !semantic.recoveryStopped && semantic.status === "pending" && Number(semantic.attempts) > 0;
}

function semanticOperation(semantic = {}) {
  return semantic.serviceWait || legacyOutage(semantic) ? RECOVERY : NORMAL;
}

function semanticCallPolicy(semantic, limit) {
  const operation = semanticOperation(semantic);
  const budget = operation === RECOVERY
    ? { maxCalls: MAX_PROBES, priorCalls: Math.max(0, Number(semantic.serviceWait?.attempts || 0) - 1) }
    : { maxCalls: limit, priorCalls: semantic.attempts ?? 0 };
  return { operation, budget };
}

function waitForSemanticService(candidate, code, now, inputFingerprint, policyVersion) {
  const previous = candidate.semanticNormalization || {};
  const wait = serviceWait(previous.serviceWait, code, now);
  const event = wait.exhausted ? RADAR_WORKFLOW_EVENTS.SEMANTIC_EXHAUSTED : RADAR_WORKFLOW_EVENTS.SEMANTIC_RETRY_SCHEDULED;
  const blockingCode = wait.exhausted ? "semantic_service_exhausted" : "semantic_service_wait";
  return {
    inputFingerprint,
    outcome: blockingCode,
    candidate: {
      ...candidate,
      semanticNormalization: {
        ...previous, budgetWait: null, status: "pending", reason: "ai-call-failed", failureClass: "service",
        serviceWait: wait, lastAttemptAt: now, nextRetryAt: wait.nextRetryAt, blockingCode, inputFingerprint, policyVersion
      },
      ...radarCandidateWorkflowPatch(candidate, event, { updatedAt: now, nextActionAt: wait.nextRetryAt, blockingCode })
    }
  };
}

module.exports = { legacyOutage, semanticCallPolicy, semanticOperation, waitForSemanticService };
