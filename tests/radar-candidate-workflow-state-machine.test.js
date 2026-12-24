"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  RADAR_CANDIDATE_STAGES,
  RADAR_WORKFLOW_EVENTS,
  normalizeRadarCandidateWorkflow,
  reopenRadarCandidateWorkflowPatch,
  transitionRadarCandidateWorkflow
} = require("../shared/radar-candidate-workflow-state-machine.js");

test("radar candidate workflow derives a visible evidence wait from legacy hydration state", () => {
  const workflow = normalizeRadarCandidateWorkflow(null, {
    sourceEvidenceHydrationStatus: "failed",
    sourceEvidenceHydrationNextRetryAt: "2026-08-01T10:00:00.000Z"
  });

  assert.equal(workflow.stage, "evidence_pending");
  assert.equal(workflow.outcome, "blocked");
  assert.equal(workflow.blockingCode, "source_evidence_not_ready");
  assert.equal(workflow.nextAction, "hydrate_evidence");
  assert.equal(workflow.nextActionAt, "2026-08-01T10:00:00.000Z");
});

test("an existing company reference is not itself a published financing update", () => {
  const workflow = normalizeRadarCandidateWorkflow(null, {
    entryId: "existing_company",
    status: "已存在，待更新融资历史"
  });

  assert.equal(workflow.stage, RADAR_CANDIDATE_STAGES.DISCOVERED);
  assert.equal(workflow.outcome, "pending");
});

test("radar candidate workflow distinguishes scheduled evidence retry from exhausted evidence", () => {
  const scheduled = transitionRadarCandidateWorkflow({}, RADAR_WORKFLOW_EVENTS.EVIDENCE_RETRY_SCHEDULED, {
    updatedAt: "2026-08-01T08:00:00.000Z",
    nextActionAt: "2026-08-01T10:00:00.000Z"
  });
  assert.equal(scheduled.ok, true);
  assert.equal(scheduled.workflow.stage, RADAR_CANDIDATE_STAGES.EVIDENCE_PENDING);
  assert.equal(scheduled.workflow.nextAction, "hydrate_evidence");
  assert.equal(scheduled.workflow.nextActionAt, "2026-08-01T10:00:00.000Z");

  const exhausted = transitionRadarCandidateWorkflow(
    scheduled.candidate,
    RADAR_WORKFLOW_EVENTS.EVIDENCE_EXHAUSTED,
    { updatedAt: "2026-08-01T10:00:00.000Z" }
  );
  assert.equal(exhausted.ok, true);
  assert.equal(exhausted.workflow.outcome, "blocked");
  assert.equal(exhausted.workflow.blockingCode, "source_evidence_exhausted");
  assert.equal(exhausted.workflow.nextAction, "await_new_evidence");
  assert.equal(exhausted.workflow.nextActionAt, "");
});

test("radar candidate workflow preserves terminal publication unless explicitly reopened", () => {
  const published = transitionRadarCandidateWorkflow({}, RADAR_WORKFLOW_EVENTS.PUBLISHED, {
    updatedAt: "2026-08-01T08:00:00.000Z"
  });
  const invalid = transitionRadarCandidateWorkflow(published.candidate, RADAR_WORKFLOW_EVENTS.INGEST_QUEUED);

  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /终态不能迁移/);

  const reopened = transitionRadarCandidateWorkflow(published.candidate, RADAR_WORKFLOW_EVENTS.REOPEN, {
    updatedAt: "2026-08-01T09:00:00.000Z"
  });
  assert.equal(reopened.ok, true);
  assert.equal(reopened.workflow.stage, RADAR_CANDIDATE_STAGES.DISCOVERED);
  assert.equal(reopened.workflow.nextAction, "evaluate_evidence");
});

test("terminal failures require an explicit reopen before retry", () => {
  const failed = transitionRadarCandidateWorkflow({}, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED);
  const invalid = transitionRadarCandidateWorkflow(failed.candidate, RADAR_WORKFLOW_EVENTS.INGEST_QUEUED);
  const reopened = transitionRadarCandidateWorkflow(failed.candidate, RADAR_WORKFLOW_EVENTS.REOPEN);

  assert.equal(invalid.ok, false);
  assert.equal(reopened.ok, true);
  assert.equal(reopened.workflow.stage, RADAR_CANDIDATE_STAGES.DISCOVERED);
});

test("terminal quality failures allow only the dedicated retained-draft recovery retry", () => {
  const failed = transitionRadarCandidateWorkflow({}, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED, {
    blockingCode: "quality"
  });
  const recovered = transitionRadarCandidateWorkflow(
    failed.candidate,
    RADAR_WORKFLOW_EVENTS.RECOVERY_RETRY_SCHEDULED,
    { nextActionAt: "2026-08-09T10:05:00.000Z" }
  );

  assert.equal(recovered.ok, true);
  assert.equal(recovered.workflow.stage, RADAR_CANDIDATE_STAGES.DRAFT_RECOVERABLE);
  assert.equal(recovered.workflow.nextAction, "repair_retained_draft");
  assert.equal(recovered.workflow.nextActionAt, "2026-08-09T10:05:00.000Z");

  for (const terminalEvent of [RADAR_WORKFLOW_EVENTS.PUBLISHED, RADAR_WORKFLOW_EVENTS.ARCHIVED]) {
    const terminal = transitionRadarCandidateWorkflow({}, terminalEvent);
    const invalid = transitionRadarCandidateWorkflow(
      terminal.candidate,
      RADAR_WORKFLOW_EVENTS.RECOVERY_RETRY_SCHEDULED
    );
    assert.equal(invalid.ok, false);
  }
});

test("retained drafts expose a targeted repair action instead of generic completion", () => {
  const result = transitionRadarCandidateWorkflow({
    autoIngestStatus: "running"
  }, RADAR_WORKFLOW_EVENTS.DRAFT_RETAINED, {
    blockingCode: "company_generation_incomplete",
    nextActionAt: "2026-08-01T08:05:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.workflow.stage, RADAR_CANDIDATE_STAGES.DRAFT_RECOVERABLE);
  assert.equal(result.workflow.outcome, "blocked");
  assert.equal(result.workflow.blockingCode, "company_generation_incomplete");
  assert.equal(result.workflow.nextAction, "repair_retained_draft");
});

test("workflow reopen helper atomically enters the requested active stage", () => {
  const patch = reopenRadarCandidateWorkflowPatch({
    autoIngestStatus: "failed",
    autoIngestDisposition: "final"
  }, RADAR_WORKFLOW_EVENTS.EVIDENCE_READY, {
    updatedAt: "2026-08-09T12:00:00.000Z"
  });

  assert.equal(patch.workflow.stage, RADAR_CANDIDATE_STAGES.READY_FOR_INGEST);
  assert.equal(patch.workflow.lastEvent, RADAR_WORKFLOW_EVENTS.EVIDENCE_READY);
});
