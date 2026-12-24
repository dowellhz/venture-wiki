const test = require("node:test");
const assert = require("node:assert/strict");
const { buildJobCancellation } = require("../storage/jobs/job-cancellation-command.js");

test("cancellation preserves outputs and checkpoint and clears execution ownership through the state machine", () => {
  const job = { id: "job", status: "running", leaseId: "lease", leaseExpiresAt: "later",
    checkpoint: { stage: "draft", draftId: "draft" }, result: { draftId: "draft" } };
  const result = buildJobCancellation(job, { now: "2026-09-28T00:00:00Z", message: "stop" });
  assert.equal(result.ok, true);
  const next = result.getValue();
  assert.equal(next.status, "cancelled");
  assert.equal(next.outcome, "cancelled");
  assert.equal(next.leaseId, "");
  assert.deepEqual(next.checkpoint, job.checkpoint);
  assert.deepEqual(next.result, job.result);
  assert.equal(job.status, "running");
});

test("queued-only cancellation does not cancel claimed work or regress terminal jobs", () => {
  for (const status of ["running", "completed", "failed", "cancelled", "unknown"]) {
    assert.equal(buildJobCancellation({ id: "job", status }, { now: "now", expectedStatuses: ["queued"] }).ok, false);
  }
  assert.equal(buildJobCancellation({ id: "job", status: "queued" }, { now: "now", expectedStatuses: ["queued"] }).ok, true);
});
