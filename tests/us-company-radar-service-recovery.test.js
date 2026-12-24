"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsRadarLease } = require("../us-company/radar-business-health-service.js");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");
const { startCandidatePublishAttempt, failCandidatePublishAttempt, isCandidatePublishRetryDue } =
  require("../us-company/candidate-publish-lifecycle.js");
const { failCandidateEnrichment } = require("../us-company/candidate-enrichment-lifecycle.js");
const { normalizeCandidateWithAi } = require("../us-company/enrichment/enrichment-search-analysis-service.js");
const { shouldEnrichCandidate } = require("../us-company/candidate-workflow-service.js");
const { createUsCompanyAdminEnrichmentActionService } = require("../us-company/admin-enrichment-action-service.js");

const now = "2026-12-24T08:00:00.000Z";

test("queued processing keeps eligible historical retries across both snapshot merges without reopening all history", async () => {
  const retry = { status: "auto_publish_ready", ingestStatus: "failed", ingestAttempts: 3,
    ingestError: "Coordination lease lost", ingestRetryExhaustedAt: "2020-01-01T00:00:00.000Z",
    publishCheckpoint: { status: "retry_exhausted", checkpointId: "original" } };
  const candidates = Array.from({ length: 85 }, (_, i) => ({
    id: "recent-" + i, nameEn: "Example Recent " + i, status: "published_new", updatedAt: now
  }));
  candidates.push(
    { ...retry, id: "due", nameEn: "Old Eligible" },
    { ...retry, id: "merged", nameEn: "Absorbed", mergedIntoCandidateId: "due", status: "archived" },
    { ...retry, id: "spent", nameEn: "Exhausted", checkpointRecovery: { startedAt: now } },
    { ...retry, id: "waiting", nameEn: "Not Due", publishServiceWait: { nextRetryAt: "2099-01-01T00:00:00Z" } }
  );
  const batches = [];
  const service = createUsCompanyAdminEnrichmentActionService({
    readEntriesForMatching: async () => [],
    applyAutomation: async rows => {
      batches.push(rows.filter(row => row.status === "auto_publish_ready").map(row => row.id));
      return { candidates: rows, changed: false };
    }
  });
  const config = { autoEnrichEnabled: "1", autoPublishEnabled: "1", maxCandidates: "80" };
  const result = await service.enrichPendingCandidates({ executeQueued: true }, { candidates, config });
  assert.equal(result.candidateCount, 82);
  const disabled = await service.enrichPendingCandidates({ executeQueued: true }, {
    candidates, config: { ...config, autoPublishEnabled: "0" }
  });
  assert.equal(disabled.candidateCount, 81);
  assert.deepEqual(batches, [["due"], []]);
});

test("US normalization defers outages and preserves enrichment material and quality attempts", async () => {
  const failure = new Error("model HTTP 402");
  await assert.rejects(normalizeCandidateWithAi(async (_candidate, _pages, context) => {
    assert.equal(context.deferServiceFailures, true);
    throw failure;
  }), /402/);
  const failed = failCandidateEnrichment({ enrichmentAttempts: 1, sourceMaterials: ["source"] }, failure, { now });
  assert.equal(failed.enrichmentAttempts, 0);
  assert.deepEqual(failed.sourceMaterials, ["source"]);
  assert.equal(shouldEnrichCandidate(failed, {}, Date.parse(now)), false);
  assert.equal(shouldEnrichCandidate(failed, {}, Date.parse(now) + 1800000), true);
  assert.equal(shouldEnrichCandidate({ ...failed, enrichmentServiceWait: { exhausted: true } }), false);
});

test("US service failures keep publication attempts, existing checkpoints and cooldowns", () => {
  const candidate = { id: "a", ingestAttempts: 1, publishCheckpoint: { checkpointId: "existing", retainedDraft: true } };
  const patch = failCandidatePublishAttempt(candidate, new Error("model HTTP 429"), {}, now);
  assert.equal(patch.ingestAttempts, 0);
  assert.equal(patch.publishCheckpoint.checkpointId, "existing");
  assert.equal(patch.publishCheckpoint.retainedDraft, true);
  assert.equal(isCandidatePublishRetryDue(patch, {}, Date.parse(now)), false);
  assert.equal(isCandidatePublishRetryDue(patch, {}, Date.parse(patch.ingestNextRetryAt)), true);
  assert.equal(failCandidatePublishAttempt(candidate, new Error("invalid field"), {}, now).ingestAttempts, 1);
});

test("historical empty profiles and coordination loss get a single additional checkpoint resume", () => {
  for (const ingestError of ["逐字段生成未返回有效字段", "Coordination lease lost"]) {
    const previous = { id: "a", ingestStatus: "failed", ingestAttempts: 3, ingestError,
      ingestRetryExhaustedAt: "2026-12-17T00:00:00.000Z", publishRecovery: { reason: "empty_profile_checkpoint" },
      publishCheckpoint: { status: "retry_exhausted", checkpointId: "retained", retainedDraft: true } };
    assert.equal(isCandidatePublishRetryDue(previous, {}, Date.parse(now)), true);
    const resumed = { ...previous, ...startCandidatePublishAttempt(previous, {}, now) };
    assert.equal(resumed.publishCheckpoint.checkpointId, "retained");
    assert.ok(resumed.checkpointRecovery);
    const failed = { ...resumed, ...failCandidatePublishAttempt(resumed, "逐字段生成未返回有效字段", {}, now) };
    assert.equal(isCandidatePublishRetryDue(failed, {}, Date.parse(now) + 86400000), false);
  }
});

test("transient radar heartbeat failure is tolerated only during a confirmed lease", async () => {
  let at = 0;
  let heartbeat;
  const store = createDurablePipelineStore();
  store.renewPipelineCheckpoint = async () => { throw new Error("temporary timeout"); };
  const lease = createUsRadarLease({ store, now: () => at,
    scheduleInterval: fn => { heartbeat = fn; }, cancelInterval: () => {} });
  const release = await lease.acquire("scan");
  at = 30000;
  await heartbeat();
  assert.equal(release.signal.aborted, false);
  at = 280000;
  await heartbeat();
  assert.equal(release.signal.aborted, true);
  await release();
});

test("a worker rechecks the run after acquiring a lease and backs off when ownership is lost", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  let at = Date.parse(now), scans = 0, reads = 0;
  const tick = createUsCompanyRadarWorkerTick({ now: () => at, acquireRunLock: async () => async () => {},
    adminService: {
      getWorkerStatus: async () => ({ config: { enabled: "1" }, latestRun: { status: "running", id: ++reads === 1 ? "old" : "new" } }),
      runManualScan: async () => { scans++; throw Object.assign(new Error("lost"), { code: "conflict" }); }
    } });
  await tick.runIfDue("interval");
  assert.equal(scans, 0);
  await assert.rejects(tick.runIfDue("interval"), /lost/);
  at += 60000;
  await tick.runIfDue("interval");
  assert.equal(scans, 1);
  at += 300000;
  await assert.rejects(tick.runIfDue("interval"), /lost/);
  assert.equal(scans, 2);
});

test("US publication reuses partial profiles after two service interruptions and publishes only once", async () => {
  const { createUsCompanyPublishPipelineService } = require("../us-company/publish-pipeline-service.js");
  const store = createDurablePipelineStore();
  const calls = {};
  const steps = ["sources", "evidence", "profile", "review", "classify", "publish", "identity"].map(name => ({
    name, version: "1", run: async ({ progress }) => {
      calls[name] = (calls[name] || 0) + 1;
      if (name === "profile") {
        if (calls.profile === 1) await progress.save({ sections: { 公司简介: "保留正文" } });
        else assert.equal(progress.restore().sections.公司简介, "保留正文");
        if (calls.profile <= 2) throw new Error("model HTTP 402");
      }
      return { name };
    }
  }));
  let candidate = { id: "a", nameEn: "Example" };
  const run = () => createUsCompanyPublishPipelineService({ store, getModelRevision: () => "v1" }).run({ candidate, steps });
  let at = now;
  for (let i = 0; i < 2; i++) {
    candidate = { ...candidate, ...startCandidatePublishAttempt(candidate, {}, at) };
    await assert.rejects(run(), error => {
      assert.match(error.message, /402/);
      candidate = { ...candidate, ...failCandidatePublishAttempt(candidate, error, {}, at) };
      assert.equal(candidate.ingestAttempts, 0);
      assert.equal(candidate.publishCheckpoint.retainedDraft, true);
      at = candidate.ingestNextRetryAt;
      return true;
    });
  }
  candidate = { ...candidate, ...startCandidatePublishAttempt(candidate, {}, at) };
  assert.deepEqual(await run(), { name: "publish" });
  assert.deepEqual(await run(), { name: "publish" });
  assert.deepEqual(calls, { sources: 1, evidence: 1, profile: 3, review: 1, classify: 1, publish: 1, identity: 1 });
});
