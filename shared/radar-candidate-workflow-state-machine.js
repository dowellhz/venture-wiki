"use strict";

const { Result } = require("./result.js");

const RADAR_WORKFLOW_VERSION = 1;

const RADAR_CANDIDATE_STAGES = Object.freeze({
  DISCOVERED: "discovered",
  SEMANTIC_PENDING: "semantic_pending",
  EVIDENCE_PENDING: "evidence_pending",
  READY_FOR_INGEST: "ready_for_ingest",
  INGEST_QUEUED: "ingest_queued",
  GENERATING: "generating",
  DRAFT_RECOVERABLE: "draft_recoverable",
  PUBLISHED: "published",
  ARCHIVED: "archived",
  TERMINAL_FAILED: "terminal_failed",
  MANUAL_REVIEW: "manual_review"
});

const RADAR_CANDIDATE_OUTCOMES = Object.freeze({
  PENDING: "pending",
  BLOCKED: "blocked",
  PUBLISHED: "published",
  ARCHIVED: "archived",
  FAILED: "failed"
});

const RADAR_WORKFLOW_EVENTS = Object.freeze({
  DISCOVER: "discover",
  SEMANTIC_PENDING: "semantic_pending",
  SEMANTIC_RETRY_SCHEDULED: "semantic_retry_scheduled",
  SEMANTIC_READY: "semantic_ready",
  SEMANTIC_EXHAUSTED: "semantic_exhausted",
  EVIDENCE_RETRY_SCHEDULED: "evidence_retry_scheduled",
  ENTITY_EVIDENCE_REQUIRED: "entity_evidence_required",
  EVIDENCE_EXHAUSTED: "evidence_exhausted",
  EVIDENCE_READY: "evidence_ready",
  INGEST_QUEUED: "ingest_queued",
  INGEST_STARTED: "ingest_started",
  DRAFT_RETAINED: "draft_retained",
  RETRY_SCHEDULED: "retry_scheduled",
  SCHEDULING_DEFERRED: "scheduling_deferred",
  RECOVERY_RETRY_SCHEDULED: "recovery_retry_scheduled",
  PUBLISHED: "published",
  ARCHIVED: "archived",
  TERMINAL_FAILED: "terminal_failed",
  MANUAL_REVIEW_REQUIRED: "manual_review_required",
  REOPEN: "reopen"
});

const TERMINAL_STAGES = new Set([
  RADAR_CANDIDATE_STAGES.PUBLISHED,
  RADAR_CANDIDATE_STAGES.ARCHIVED,
  RADAR_CANDIDATE_STAGES.TERMINAL_FAILED
]);

function transitionRadarCandidateWorkflow(candidate = {}, event, context = {}) {
  const current = normalizeRadarCandidateWorkflow(candidate.workflow, candidate, context);
  const eventName = String(event || "").trim();
  if (!Object.values(RADAR_WORKFLOW_EVENTS).includes(eventName)) {
    return Result.fail(`未知雷达候选事件：${eventName || "(empty)"}`, { event: eventName, current });
  }
  if (TERMINAL_STAGES.has(current.stage) && ![
    RADAR_WORKFLOW_EVENTS.PUBLISHED,
    RADAR_WORKFLOW_EVENTS.ARCHIVED,
    RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED,
    RADAR_WORKFLOW_EVENTS.REOPEN,
    ...(current.stage === RADAR_CANDIDATE_STAGES.TERMINAL_FAILED
      ? [RADAR_WORKFLOW_EVENTS.RECOVERY_RETRY_SCHEDULED]
      : [])
  ].includes(eventName)) {
    return Result.fail(`雷达候选终态不能迁移：${current.stage} -> ${eventName}`, {
      event: eventName,
      current
    });
  }
  const next = workflowForEvent(current, eventName, context);
  return Result.ok({
    candidate: { ...candidate, workflow: next },
    workflow: next,
    previous: current,
    event: eventName
  });
}

function radarCandidateWorkflowPatch(candidate = {}, event, context = {}) {
  const result = transitionRadarCandidateWorkflow(candidate, event, context);
  if (!result.ok) throw new Error(result.error);
  return { workflow: result.workflow };
}

function reopenRadarCandidateWorkflowPatch(candidate = {}, nextEvent = "", context = {}) {
  const reopened = transitionRadarCandidateWorkflow(candidate, RADAR_WORKFLOW_EVENTS.REOPEN, context);
  if (!reopened.ok) throw new Error(reopened.error);
  return nextEvent
    ? radarCandidateWorkflowPatch(reopened.candidate, nextEvent, context)
    : { workflow: reopened.workflow };
}

function normalizeRadarCandidateWorkflow(workflow = null, candidate = {}, context = {}) {
  const value = workflow && typeof workflow === "object" ? workflow : {};
  const legacy = deriveLegacyWorkflow(candidate, context);
  const stage = validStage(value.stage) ? value.stage : legacy.stage;
  const normalized = {
    version: RADAR_WORKFLOW_VERSION,
    stage,
    outcome: validOutcome(value.outcome) ? value.outcome : legacy.outcome,
    blockingCode: text(value.blockingCode || legacy.blockingCode),
    nextAction: text(value.nextAction || legacy.nextAction),
    nextActionAt: text(value.nextActionAt || legacy.nextActionAt),
    updatedAt: text(value.updatedAt || context.updatedAt || candidate.updatedAt || candidate.autoIngestAt),
    lastEvent: text(value.lastEvent || legacy.lastEvent)
  };
  return normalizeTerminalWorkflow(normalized);
}

function workflowForEvent(current, event, context) {
  const updatedAt = text(context.updatedAt) || new Date().toISOString();
  const base = {
    ...current,
    version: RADAR_WORKFLOW_VERSION,
    updatedAt,
    lastEvent: event
  };
  const blockingCode = text(context.blockingCode);
  const nextActionAt = text(context.nextActionAt);
  const byEvent = {
    [RADAR_WORKFLOW_EVENTS.DISCOVER]: pending(base, RADAR_CANDIDATE_STAGES.DISCOVERED, "evaluate_evidence"),
    [RADAR_WORKFLOW_EVENTS.SEMANTIC_PENDING]: pending(base, RADAR_CANDIDATE_STAGES.SEMANTIC_PENDING, "normalize_semantics"),
    [RADAR_WORKFLOW_EVENTS.SEMANTIC_RETRY_SCHEDULED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.SEMANTIC_PENDING,
      blockingCode: blockingCode || "semantic_normalization_retry_scheduled",
      nextAction: "normalize_semantics",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.SEMANTIC_READY]: pending(base, RADAR_CANDIDATE_STAGES.DISCOVERED, "evaluate_evidence"),
    [RADAR_WORKFLOW_EVENTS.SEMANTIC_EXHAUSTED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.SEMANTIC_PENDING,
      blockingCode: blockingCode || "semantic_normalization_exhausted",
      nextAction: "await_semantic_recovery"
    }),
    [RADAR_WORKFLOW_EVENTS.EVIDENCE_RETRY_SCHEDULED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING,
      blockingCode: blockingCode || "source_evidence_not_ready",
      nextAction: "hydrate_evidence",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.EVIDENCE_EXHAUSTED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING,
      blockingCode: blockingCode || "source_evidence_exhausted",
      nextAction: "await_new_evidence"
    }),
    [RADAR_WORKFLOW_EVENTS.ENTITY_EVIDENCE_REQUIRED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING,
      blockingCode: "entity-routing-evidence",
      nextAction: "supplement_entity_evidence",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.EVIDENCE_READY]: pending(base, RADAR_CANDIDATE_STAGES.READY_FOR_INGEST, "enqueue_ingest"),
    [RADAR_WORKFLOW_EVENTS.INGEST_QUEUED]: pending(base, RADAR_CANDIDATE_STAGES.INGEST_QUEUED, "run_ingest"),
    [RADAR_WORKFLOW_EVENTS.INGEST_STARTED]: pending(base, RADAR_CANDIDATE_STAGES.GENERATING, "continue_generation"),
    [RADAR_WORKFLOW_EVENTS.DRAFT_RETAINED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.DRAFT_RECOVERABLE,
      blockingCode: blockingCode || "draft_quality_blocked",
      nextAction: "repair_retained_draft",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.SCHEDULING_DEFERRED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.INGEST_QUEUED,
      blockingCode: "scheduling_budget_exhausted",
      nextAction: "await_scheduling_recovery"
    }),
    [RADAR_WORKFLOW_EVENTS.RETRY_SCHEDULED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.READY_FOR_INGEST,
      blockingCode: blockingCode || "retry_scheduled",
      nextAction: "retry_ingest",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.RECOVERY_RETRY_SCHEDULED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.DRAFT_RECOVERABLE,
      blockingCode: blockingCode || "recovery_retry_scheduled",
      nextAction: "repair_retained_draft",
      nextActionAt
    }),
    [RADAR_WORKFLOW_EVENTS.PUBLISHED]: terminal(base, RADAR_CANDIDATE_STAGES.PUBLISHED, RADAR_CANDIDATE_OUTCOMES.PUBLISHED),
    [RADAR_WORKFLOW_EVENTS.ARCHIVED]: terminal(base, RADAR_CANDIDATE_STAGES.ARCHIVED, RADAR_CANDIDATE_OUTCOMES.ARCHIVED),
    [RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED]: terminal(base, RADAR_CANDIDATE_STAGES.TERMINAL_FAILED, RADAR_CANDIDATE_OUTCOMES.FAILED, blockingCode || "retry_exhausted"),
    [RADAR_WORKFLOW_EVENTS.MANUAL_REVIEW_REQUIRED]: blocked(base, {
      stage: RADAR_CANDIDATE_STAGES.MANUAL_REVIEW,
      blockingCode: blockingCode || "manual_review_required",
      nextAction: "manual_review"
    }),
    [RADAR_WORKFLOW_EVENTS.REOPEN]: pending(base, RADAR_CANDIDATE_STAGES.DISCOVERED, "evaluate_evidence")
  };
  return normalizeTerminalWorkflow(byEvent[event]);
}

function deriveLegacyWorkflow(candidate = {}, context = {}) {
  if (candidate.autoIngestEntryId || candidate.publishedEntryId || candidate.publishedUsCompanyId) {
    return legacy(RADAR_CANDIDATE_STAGES.PUBLISHED, RADAR_CANDIDATE_OUTCOMES.PUBLISHED, "published");
  }
  if (candidate.autoIngestStatus === "suppressed" || candidate.archivedAt || /^archived/.test(text(candidate.status))) {
    return legacy(RADAR_CANDIDATE_STAGES.ARCHIVED, RADAR_CANDIDATE_OUTCOMES.ARCHIVED, "archived");
  }
  if (candidate.autoIngestStatus === "failed" && candidate.autoIngestDisposition === "final") {
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.TERMINAL_FAILED, RADAR_CANDIDATE_OUTCOMES.FAILED, "terminal_failed"),
      blockingCode: text(candidate.autoIngestFailureCategory) || "retry_exhausted"
    };
  }
  if (candidate.autoIngestDisposition === "recoverable-draft" || candidate.autoIngestDraftId) {
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.DRAFT_RECOVERABLE, RADAR_CANDIDATE_OUTCOMES.BLOCKED, "draft_retained"),
      blockingCode: text(candidate.autoIngestFailureCategory) || "draft_quality_blocked",
      nextAction: "repair_retained_draft"
    };
  }
  if (candidate.autoIngestDisposition === "evidence-exhausted") {
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING, RADAR_CANDIDATE_OUTCOMES.BLOCKED, "evidence_exhausted"),
      blockingCode: "source_evidence_exhausted",
      nextAction: "await_new_evidence"
    };
  }
  if (candidate.autoIngestStatus === "running") {
    return legacy(RADAR_CANDIDATE_STAGES.GENERATING, RADAR_CANDIDATE_OUTCOMES.PENDING, "ingest_started", "continue_generation");
  }
  if (candidate.autoIngestStatus === "retrying") {
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.READY_FOR_INGEST, RADAR_CANDIDATE_OUTCOMES.BLOCKED, "retry_scheduled", "retry_ingest"),
      blockingCode: text(candidate.autoIngestFailureCategory) || "retry_scheduled",
      nextActionAt: text(candidate.autoIngestNextRetryAt)
    };
  }
  if (candidate.sourceEvidenceHydrationStatus === "failed") {
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING, RADAR_CANDIDATE_OUTCOMES.BLOCKED, "evidence_retry_scheduled", "hydrate_evidence"),
      blockingCode: "source_evidence_not_ready",
      nextActionAt: text(candidate.sourceEvidenceHydrationNextRetryAt)
    };
  }
  if (candidate.semanticNormalization?.status && candidate.semanticNormalization.status !== "confirmed") {
    const nextActionAt = text(candidate.semanticNormalization.nextRetryAt);
    return {
      ...legacy(RADAR_CANDIDATE_STAGES.SEMANTIC_PENDING, RADAR_CANDIDATE_OUTCOMES.BLOCKED,
        "semantic_retry_scheduled", "normalize_semantics", nextActionAt),
      blockingCode: text(candidate.semanticNormalization.blockingCode) || "semantic_normalization_pending"
    };
  }
  return legacy(RADAR_CANDIDATE_STAGES.DISCOVERED, RADAR_CANDIDATE_OUTCOMES.PENDING, "discover", "evaluate_evidence", context.nextActionAt);
}

function pending(base, stage, nextAction) {
  return {
    ...base,
    stage,
    outcome: RADAR_CANDIDATE_OUTCOMES.PENDING,
    blockingCode: "",
    nextAction,
    nextActionAt: ""
  };
}

function blocked(base, { stage, blockingCode, nextAction, nextActionAt = "" }) {
  return {
    ...base,
    stage,
    outcome: RADAR_CANDIDATE_OUTCOMES.BLOCKED,
    blockingCode,
    nextAction,
    nextActionAt
  };
}

function terminal(base, stage, outcome, blockingCode = "") {
  return {
    ...base,
    stage,
    outcome,
    blockingCode,
    nextAction: "",
    nextActionAt: ""
  };
}

function legacy(stage, outcome, lastEvent, nextAction = "", nextActionAt = "") {
  return { stage, outcome, blockingCode: "", nextAction, nextActionAt: text(nextActionAt), lastEvent };
}

function normalizeTerminalWorkflow(workflow) {
  if (workflow.stage === RADAR_CANDIDATE_STAGES.PUBLISHED) {
    return terminal(workflow, workflow.stage, RADAR_CANDIDATE_OUTCOMES.PUBLISHED);
  }
  if (workflow.stage === RADAR_CANDIDATE_STAGES.ARCHIVED) {
    return terminal(workflow, workflow.stage, RADAR_CANDIDATE_OUTCOMES.ARCHIVED);
  }
  if (workflow.stage === RADAR_CANDIDATE_STAGES.TERMINAL_FAILED) {
    return terminal(workflow, workflow.stage, RADAR_CANDIDATE_OUTCOMES.FAILED, workflow.blockingCode || "retry_exhausted");
  }
  return workflow;
}

function validStage(value) {
  return Object.values(RADAR_CANDIDATE_STAGES).includes(String(value || ""));
}

function validOutcome(value) {
  return Object.values(RADAR_CANDIDATE_OUTCOMES).includes(String(value || ""));
}

function text(value) {
  return String(value || "").trim();
}

module.exports = {
  RADAR_CANDIDATE_OUTCOMES,
  RADAR_CANDIDATE_STAGES,
  RADAR_WORKFLOW_EVENTS,
  RADAR_WORKFLOW_VERSION,
  normalizeRadarCandidateWorkflow,
  radarCandidateWorkflowPatch,
  reopenRadarCandidateWorkflowPatch,
  transitionRadarCandidateWorkflow
};
