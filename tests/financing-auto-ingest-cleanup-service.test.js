"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createRadarAutoIngestCleanupService
} = require("../radar-company/financing-auto-ingest-cleanup-service.js");
const {
  createRadarAutoIngestFailureService
} = require("../radar-company/financing-auto-ingest-failure-service.js");

test("radar cleanup preserves a persisted running job even with an old heartbeat", async () => {
  let radar = {
    candidates: [{
      companyName: "暂停公司",
      autoIngestStatus: "running",
      autoIngestAt: "2020-01-01T00:00:00.000Z",
      autoIngestJobId: "job_financing_radar_stale"
    }]
  };
  const failureService = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (candidate, patch) => {
      radar = {
        ...radar,
        candidates: radar.candidates.map((item) => item.companyName === candidate.companyName
          ? { ...item, ...patch }
          : item)
      };
    },
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_stale",
        type: "ingest-materials",
        status: "running",
        heartbeatAt: "2020-01-01T00:00:00.000Z",
        payload: { companyName: "暂停公司" }
      }]
    },
    readReconciledState: async () => ({ financingRadar: radar }),
    persistCandidate: async (candidate, patch) => {
      radar = { ...radar, candidates: radar.candidates.map(item => item === candidate ? { ...item, ...patch } : item) };
    },
    scheduleCandidateAutoIngestRetry: failureService.scheduleCandidateAutoIngestRetry,
    audit: { record: async () => {} },
    processStartedAtMs: Date.now()
  });

  const state = await service.cleanupStaleAutoIngestRuns();

  assert.equal(state.financingRadar.candidates[0].autoIngestStatus, "running");
  assert.equal(state.financingRadar.candidates[0].autoIngestJobId, "job_financing_radar_stale");
});

test("radar cleanup returns a cancelled duplicate job candidate to the ingest queue", async () => {
  const cancelled = [];
  let radar = {
    candidates: [{
      id: "candidate_queued",
      companyName: "重复公司",
      autoIngestStatus: "running",
      autoIngestJobId: "job_queued"
    }]
  };
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_running",
        type: "ingest-materials",
        status: "running",
        heartbeatAt: new Date().toISOString(),
        payload: { companyName: "重复公司", channel: "融资雷达" }
      }, {
        id: "job_queued",
        type: "ingest-materials",
        status: "queued",
        payload: { companyName: "重复公司", channel: "融资雷达" }
      }],
      cancelIngestJobs: async (ids) => { cancelled.push(...ids); return { ok: true, cancelledIds: [...ids] }; }
    },
    readReconciledState: async () => ({ financingRadar: radar }),
    persistCandidate: async (candidate, patch) => {
      radar = { ...radar, candidates: radar.candidates.map(item => item === candidate ? { ...item, ...patch } : item) };
    },
    audit: { record: async () => {} }
  });

  const changed = await service.cleanupDuplicateActiveRadarJobs();

  assert.equal(changed, 1);
  assert.deepEqual(cancelled, ["job_queued"]);
  assert.equal(radar.candidates[0].autoIngestStatus, "");
  assert.equal(radar.candidates[0].workflow.stage, "ready_for_ingest");
});

test("radar cleanup keeps a queued company when only a stale running job exceeds the nominal limit", async () => {
  const cancelled = [];
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_stale",
        type: "ingest-materials",
        status: "running",
        heartbeatAt: "2020-01-01T00:00:00.000Z",
        payload: { companyName: "暂停公司" }
      }, {
        id: "job_financing_radar_next",
        type: "ingest-materials",
        status: "queued",
        payload: { companyName: "下一家公司" }
      }],
      cancelIngestJobs: async (ids) => { cancelled.push(...ids); return { ok: true, cancelledIds: [...ids] }; }
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [] } }),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });

  const changed = await service.cleanupExcessActiveRadarJobs(1);

  assert.equal(changed, 0);
  assert.deepEqual(cancelled, []);
});

test("radar cleanup cancels an overdue queued job and schedules a bounded candidate retry", async () => {
  const cancelled = [];
  const audits = [];
  let radar = {
    candidates: [{
      id: "candidate_stalled",
      companyName: "排队公司",
      autoIngestStatus: "running",
      autoIngestAttempts: 0,
      autoIngestJobId: "job_financing_radar_stalled"
    }, {
      id: "candidate_fresh",
      companyName: "新任务公司",
      autoIngestStatus: "running",
      autoIngestJobId: "job_financing_radar_fresh"
    }]
  };
  const audit = { record: async (type, detail) => audits.push({ type, detail }) };
  const failureService = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (candidate, patch) => {
      radar = {
        ...radar,
        candidates: radar.candidates.map((item) => item.id === candidate.id ? { ...item, ...patch } : item)
      };
    },
    writeRadarState: async () => {},
    audit
  });
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_stalled",
        type: "ingest-materials",
        status: "queued",
        updatedAt: "2026-08-20T05:29:00.000Z",
        payload: { companyName: "排队公司", channel: "融资雷达" }
      }, {
        id: "job_financing_radar_fresh",
        type: "ingest-materials",
        status: "queued",
        updatedAt: "2026-08-20T05:50:00.000Z",
        payload: { companyName: "新任务公司", channel: "融资雷达" }
      }],
      cancelIngestJobs: async (ids) => { cancelled.push(...ids); return { ok: true, cancelledIds: [...ids] }; }
    },
    readReconciledState: async () => ({ financingRadar: radar }),
    writeRadarState: async () => {},
    scheduleCandidateAutoIngestRetry: failureService.scheduleCandidateAutoIngestRetry,
    audit,
    nowMs: () => Date.parse("2026-08-20T06:00:00.000Z")
  });

  const changed = await service.cleanupStaleQueuedRadarJobs({
    autoIngestMaxAttempts: 2,
    autoIngestRetryDelayMs: 30 * 60 * 1000,
    autoIngestQueueStaleMs: 30 * 60 * 1000
  });

  assert.equal(changed, 1);
  assert.deepEqual(cancelled, ["job_financing_radar_stalled"]);
  assert.equal(radar.candidates[0].autoIngestStatus, "retrying");
  assert.equal(radar.candidates[0].autoIngestJobId, "");
  assert.equal(radar.candidates[0].workflow.stage, "ready_for_ingest");
  assert.equal(radar.candidates[1].autoIngestStatus, "running");
  assert.equal(audits.at(-1).type, "financing.radar.ingest.queue_stalled");
  assert.equal(audits.at(-1).detail.scheduled, 1);
});

test("stale queue cleanup only retries confirmed cancellations and ignores jobs claimed after the snapshot", async () => {
  const retried = [];
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => ["claimed", "cancelled"].map(id => ({
        id, status: "queued", updatedAt: "2026-09-28T00:00:00Z", type: "ingest-materials", payload: { channel: "融资雷达" }
      })),
      cancelIngestJobs: async (_ids, _message, options) => {
        assert.deepEqual(options.expectedStatuses, ["queued"]);
        return { ok: true, changed: 1, cancelledIds: ["cancelled"] };
      }
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [
      { id: "a", autoIngestJobId: "claimed" }, { id: "b", autoIngestJobId: "cancelled" }
    ] } }),
    scheduleCandidateAutoIngestRetry: async candidate => retried.push(candidate.id),
    audit: { record: async () => {} }, nowMs: () => Date.parse("2026-09-28T01:00:00Z")
  });
  assert.equal(await service.cleanupStaleQueuedRadarJobs(), 1);
  assert.deepEqual(retried, ["b"]);
});

test("failed cancellation does not mutate a candidate or consume its retry budget", async () => {
  let reads = 0;
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{ id: "a", type: "ingest-materials", status: "queued", updatedAt: "2026-09-28T00:00:00Z", payload: { channel: "融资雷达" } }],
      cancelIngestJobs: async () => ({ ok: false, error: "unavailable" })
    },
    readReconciledState: async () => { reads += 1; },
    nowMs: () => Date.parse("2026-09-28T01:00:00Z")
  });
  await assert.rejects(service.cleanupStaleQueuedRadarJobs(), /保留候选原状态/);
  assert.equal(reads, 0);
});

test("durable queue cleanup records recovery action and never invokes legacy content retry", async () => {
  const actions = [];
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => [{ id: "a", type: "ingest-materials", status: "queued", updatedAt: "2026-09-28T00:00:00Z", payload: { channel: "融资雷达" } }],
      cancelIngestJobs: async (ids, _message, options) => {
        actions.push("cancel");
        assert.equal(options.recoveryAction, "queue-stalled");
        assert.deepEqual(options.expectedStatuses, ["queued"]);
        return { ok: true, cancelledIds: [...ids] };
      }
    },
    recoveryService: { enabled: true, recover: async () => { actions.push("recover"); } },
    scheduleCandidateAutoIngestRetry: async () => assert.fail("must not charge content budget"),
    readReconciledState: async () => assert.fail("must not use aggregate mutation"),
    nowMs: () => Date.parse("2026-09-28T01:00:00Z")
  });
  assert.equal(await service.cleanupStaleQueuedRadarJobs(), 1);
  assert.deepEqual(actions, ["cancel", "recover"]);
});

test("orphan cleanup resolves every binding beyond the global summary limit and preserves terminal results", async () => {
  const candidates = Array.from({ length: 503 }, (_, i) => ({
    id: `candidate_${i}`, autoIngestJobId: `job_${i}`, autoIngestStatus: "running",
    autoIngestAt: "2020-01-01T00:00:00Z"
  }));
  const batches = [];
  const service = createRadarAutoIngestCleanupService({
    readReconciledState: async () => ({ financingRadar: { candidates } }),
    jobStore: { readIngestJobSummaries: async options => {
      assert.equal(options.statuses, undefined);
      assert.equal(options.limit, options.ids.length);
      assert.ok(options.ids.length <= 100);
      batches.push(options.ids);
      return options.ids.map((id, i) => ({ id, status: ["running", "queued", "completed", "failed", "cancelled"][i % 5] }));
    } },
    scheduleCandidateAutoIngestRetry: async () => assert.fail("existing jobs require reconciliation, not orphan retry")
  });
  await service.cleanupStaleAutoIngestRuns();
  assert.deepEqual(batches.flat(), candidates.map(candidate => candidate.autoIngestJobId));
  assert.equal(batches.length, 6);
});

test("orphan lookup failure cannot be treated as missing jobs", async () => {
  const service = createRadarAutoIngestCleanupService({
    readReconciledState: async () => ({ financingRadar: { candidates: [
      { autoIngestStatus: "running", autoIngestJobId: "unreadable", autoIngestAt: "2020-01-01T00:00:00Z" }
    ] } }),
    jobStore: { readIngestJobSummaries: async () => { throw new Error("database unavailable"); } },
    scheduleCandidateAutoIngestRetry: async () => assert.fail("must retain binding on read failure")
  });
  await assert.rejects(service.cleanupStaleAutoIngestRuns(), /database unavailable/);
});

test("missing-job cleanup uses the injected clock and preserves a recent unbound candidate", async () => {
  const retried = [];
  const candidates = [
    { id: "old", autoIngestStatus: "running", autoIngestJobId: "missing", autoIngestAt: "2026-09-28T00:00:00Z" },
    { id: "recent", autoIngestStatus: "running", autoIngestAt: "2026-09-28T00:59:00Z" }
  ];
  const service = createRadarAutoIngestCleanupService({
    readReconciledState: async () => ({ financingRadar: { candidates } }),
    jobStore: { readIngestJobSummaries: async () => [] },
    scheduleCandidateAutoIngestRetry: async candidate => retried.push(candidate.id),
    audit: { record: async () => {} },
    processStartedAtMs: Date.parse("2026-09-27T00:00:00Z"),
    nowMs: () => Date.parse("2026-09-28T01:00:00Z")
  });
  await service.cleanupStaleAutoIngestRuns();
  assert.deepEqual(retried, ["old"]);
});

test("cancelled duplicate reset propagates a candidate conflict without aggregate fallback", async () => {
  const candidate = { id: "candidate", autoIngestJobId: "duplicate" };
  let attempts = 0;
  const service = createRadarAutoIngestCleanupService({
    jobStore: {
      readIngestJobSummaries: async () => ["keep", "duplicate"].map((id, i) => ({
        id, type: "ingest-materials", status: i ? "queued" : "running",
        payload: { companyName: "同一公司", channel: "融资雷达" }
      })),
      cancelIngestJobs: async () => ({ ok: true, cancelledIds: ["duplicate"] })
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    persistCandidate: async (snapshot, patch) => {
      assert.equal(snapshot, candidate);
      assert.equal(snapshot.autoIngestJobId, "duplicate");
      assert.equal(patch.autoIngestJobId, "");
      attempts += 1;
      throw Object.assign(new Error("new binding"), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
    },
    writeRadarState: async () => assert.fail("must not overwrite aggregate"),
    audit: { record: async () => assert.fail("must not report successful reset") }
  });
  await assert.rejects(service.cleanupDuplicateActiveRadarJobs(), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
  assert.equal(attempts, 1);
  assert.equal(candidate.autoIngestJobId, "duplicate");
});
