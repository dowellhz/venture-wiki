"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  canTransitionJob,
  deriveJobOutcome,
  transitionJobRecord
} = require("../storage/jobs/job-state-machine.js");

test("job state machine keeps terminal states monotonic", () => {
  assert.equal(canTransitionJob("completed", "queued"), false);
  assert.equal(canTransitionJob("failed", "running"), false);
  assert.equal(canTransitionJob("running", "queued"), false);
  assert.equal(canTransitionJob("running", "queued", { allowRequeue: true }), true);

  const rejected = transitionJobRecord({ id: "job_terminal", status: "completed" }, { status: "queued" });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /completed -> queued/u);
});

test("prospectus quality-blocked drafts are completed outcomes rather than execution failures", () => {
  const outcome = deriveJobOutcome({
    type: "industry-prospectus-analysis",
    status: "completed",
    result: { ok: true, status: "draft", draftId: "draft_momenta", approvalBlocked: true }
  });

  assert.equal(outcome, "draft_blocked");
  assert.equal(deriveJobOutcome({
    type: "industry-prospectus-analysis",
    status: "failed",
    result: { ok: false, status: "draft", outcome: "publish_failed", autoPublishError: "storage unavailable" }
  }), "publish_failed");
  assert.equal(deriveJobOutcome({
    status: "failed",
    result: { ok: false, outcome: "published" }
  }), "execution_failed");
  assert.equal(deriveJobOutcome({ status: "failed" }), "execution_failed");
});

test("completed ingest jobs with a retained unpublished draft derive draft_blocked", () => {
  const retainedDraft = {
    status: "completed",
    outcome: "completed",
    result: {
      ok: true,
      draftId: "draft_sensetime_healthcare",
      entryId: "",
      autoApproved: false
    }
  };

  assert.equal(deriveJobOutcome(retainedDraft), "draft_blocked");
  assert.equal(deriveJobOutcome({
    ...retainedDraft,
    result: { ...retainedDraft.result, entryId: "entry_sensetime_healthcare" }
  }), "published");
  assert.equal(deriveJobOutcome({
    ...retainedDraft,
    result: { ...retainedDraft.result, draftId: "", autoApproved: false }
  }), "completed");
});

test("claim transition clears stale shutdown metadata and terminal transition clears the lease", () => {
  const claimed = transitionJobRecord({
    id: "job_resume",
    status: "queued",
    shutdownAt: "2026-07-22T12:00:00.000Z",
    shutdownReason: "server_shutdown"
  }, {
    status: "running",
    leaseId: "lease_new",
    leaseExpiresAt: "2026-07-23T01:00:00.000Z"
  });
  assert.equal(claimed.ok, true);
  assert.equal(claimed.shutdownAt, "");
  assert.equal(claimed.shutdownReason, "");

  const completed = transitionJobRecord(claimed.getValue(), { status: "completed" });
  assert.equal(completed.ok, true);
  assert.equal(completed.leaseId, "");
  assert.equal(completed.leaseExpiresAt, "");
  assert.deepEqual(completed.terminalExecution, {
    version: 1,
    jobId: "job_resume",
    leaseId: "lease_new",
    leaseExpiresAt: "2026-07-23T01:00:00.000Z",
    terminalStatus: "completed",
    recordedAt: ""
  });
});

test("terminal execution evidence is immutable and queued cancellation does not invent a claim", () => {
  const evidence = { version: 1, jobId: "job", leaseId: "lease_old", terminalStatus: "failed", recordedAt: "before" };
  const repeated = transitionJobRecord({ id: "job", status: "failed", terminalExecution: evidence }, { status: "failed" });
  assert.equal(repeated.ok, true);
  assert.strictEqual(repeated.terminalExecution, evidence);

  const queued = transitionJobRecord({ id: "queued", status: "queued", leaseId: "" }, {
    status: "cancelled", updatedAt: "2026-10-01T00:00:00.000Z"
  });
  assert.equal(queued.ok, true);
  assert.equal(queued.terminalExecution, undefined);
});
