const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSchedulingRecoveryPatch, createFinancingJobRecoveryService } = require("../radar-company/financing-job-recovery-service.js");
const nowMs = Date.parse("2026-09-28T00:00:00Z");
const recovery = { taskId: "recovery", jobId: "job", createdAt: new Date(nowMs).toISOString(), reason: "queue timeout", action: "queue-stalled" };
const candidate = { id: "candidate", autoIngestJobId: "job", autoIngestStatus: "running", autoIngestAttempts: 1, autoIngestDraftId: "draft", workflow: { stage: "ingest_queued", outcome: "pending" } };

test("queue recovery consumes a separate bounded budget and retains content attempts and draft", () => {
  const result = buildSchedulingRecoveryPatch(candidate, recovery, {}, nowMs);
  const next = { ...candidate, ...result.patch };
  assert.equal(next.autoIngestAttempts, 1);
  assert.equal(next.autoIngestDraftId, "draft");
  assert.equal(next.schedulingRecovery.attempts, 1);
  assert.equal(next.autoIngestStatus, "retrying");
  assert.equal(next.autoIngestJobId, "");
});

test("exhausted scheduling budget waits visibly without requiring content review", () => {
  const result = buildSchedulingRecoveryPatch({ ...candidate, schedulingRecovery: { attempts: 2 } }, recovery, {}, nowMs);
  assert.equal(result.patch.autoIngestDisposition, "scheduling-wait");
  assert.equal(result.patch.workflow.nextAction, "await_scheduling_recovery");
  assert.equal(result.patch.autoIngestNextRetryAt, "");
  assert.equal(result.patch.autoIngestAttempts, undefined);
});

test("published or rebound candidates are not reset by old recovery", () => {
  for (const current of [null, { ...candidate, autoIngestJobId: "new" }, { ...candidate, autoIngestEntryId: "entry" }]) {
    assert.equal(buildSchedulingRecoveryPatch(current, recovery, {}, nowMs).superseded, true);
  }
});

test("consumer persists failures for bounded retry instead of losing recovery intent", async () => {
  const deferred = [];
  const service = createFinancingJobRecoveryService({
    store: {
      isEnabled: () => true,
      readRadarJobRecoveries: async () => [{ candidate, recovery, version: 1 }],
      commitRadarJobRecovery: async () => ({ ok: false, error: "lease active" }),
      deferRadarJobRecovery: async (...args) => deferred.push(args)
    },
    audit: { record: async () => {} }, nowMs: () => nowMs
  });
  await service.recover();
  assert.deepEqual(deferred, [["recovery", "lease active"]]);
});

test("only eligible, fresh queue stalls can use the one-time scheduling continuation", () => {
  const { canResumeExhaustedScheduling } = require("../radar-company/financing-job-recovery-service.js");
  const waiting = {
    id: "queue-stall",
    companyName: "创明科技",
    discoveredAt: "2026-09-27T00:00:00.000Z",
    sourceUrl: "https://example.com/funding",
    manualEvidenceEvaluation: { status: "succeeded", ready: true },
    autoIngestStatus: "failed",
    autoIngestFailureCategory: "queue-stalled",
    workflow: { outcome: "blocked", blockingCode: "scheduling_budget_exhausted" },
    schedulingRecovery: { attempts: 3, exhausted: true }
  };
  assert.equal(canResumeExhaustedScheduling(waiting, [], { lookbackDays: 7 }, nowMs), true);
  assert.equal(canResumeExhaustedScheduling(waiting, [], { lookbackDays: 7 }, nowMs + 7 * 86400000), false);
  assert.equal(canResumeExhaustedScheduling({ ...waiting, autoIngestDraftId: "retained" }, [], { lookbackDays: 7 }, nowMs), false);
  assert.equal(canResumeExhaustedScheduling({
    ...waiting, schedulingRecovery: { ...waiting.schedulingRecovery, resumedAt: new Date(nowMs).toISOString() }
  }, [], { lookbackDays: 7 }, nowMs), false);
});
