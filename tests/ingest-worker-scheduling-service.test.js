"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  BACKGROUND_ONLY_JOB_TYPES,
  createIngestWorkerSchedulingService,
  IDLE_ONLY_JOB_TYPES
} = require("../ingest/ingest-worker-scheduling-service.js");
const { createPersistedJobLifecycle } = require("../storage/jobs/persisted-job-lifecycle.js");

test("ingest worker scheduling requeues expired leases and ignores server-owned Feishu work", async () => {
  const requeued = [];
  const logs = [];
  let nowValue = "2026-08-02T00:00:00.000Z";
  const service = createService({
    now: () => nowValue,
    persistentJobStore: {
      readRunnableJobs: async () => [
        {
          id: "job_expired",
          type: "ingest",
          status: "running",
          version: 3,
          leaseExpiresAt: "2026-08-01T23:59:00.000Z"
        },
        {
          id: "job_feishu_report_active",
          type: "ingest",
          status: "running",
          version: 2,
          leaseExpiresAt: "2026-08-01T23:59:00.000Z",
          payload: { channel: "飞书" }
        }
      ],
      requeueJob: async (id, patch) => {
        requeued.push({ id, patch });
        return { id };
      }
    },
    log: (message) => logs.push(message)
  });

  service.resetCleanupClock();
  nowValue = "2026-08-02T00:01:01.000Z";
  await service.maintainPersistedJobsIfDue();

  assert.deepEqual(requeued.map((item) => item.id), ["job_expired"]);
  assert.equal(requeued[0].patch.shutdownReason, "lease-expired");
  assert.equal(logs.includes("expired jobs requeued: 1"), true);
});

test("ingest worker scheduling keeps background job families in the idle-only policy", async () => {
  const service = createService({
    persistentJobStore: { readJobs: async () => [] }
  });

  const jobTypes = await service.resolveJobTypes();

  assert.equal(IDLE_ONLY_JOB_TYPES.length >= 9, true);
  assert.equal(jobTypes.length > 0, true);
});

test("web corpus frontier yields its claim scope while maintenance work is pending", async () => {
  const service = createService({
    jobTypes: ["company-directory-classification", "web-corpus-frontier"],
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "frontier_stuck",
        type: "web-corpus-frontier",
        status: "running",
        updatedAt: "2026-08-01T22:00:00.000Z"
      }, {
        id: "classification_1",
        type: "company-directory-classification",
        status: "queued",
        updatedAt: "2026-08-01T23:59:00.000Z"
      }],
      readJobSummaries: async () => []
    }
  });

  const selected = await service.resolveJobTypes();

  assert.deepEqual(BACKGROUND_ONLY_JOB_TYPES, ["web-corpus-frontier"]);
  assert.equal(selected.includes("company-directory-classification"), true);
  assert.equal(selected.includes("web-corpus-frontier"), false);
});

test("web corpus frontier remains runnable when it is the only pending work", async () => {
  const service = createService({
    jobTypes: ["company-directory-classification", "web-corpus-frontier"],
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "frontier_1",
        type: "web-corpus-frontier",
        status: "queued",
        updatedAt: "2026-08-01T23:59:00.000Z"
      }],
      readJobSummaries: async () => []
    }
  });

  const selected = await service.resolveJobTypes();

  assert.equal(selected.includes("web-corpus-frontier"), true);
});

test("web corpus frontier fails closed when the worker cannot verify an idle queue", async () => {
  const service = createService({
    jobTypes: ["company-directory-classification", "web-corpus-frontier"],
    persistentJobStore: {
      readRunnableJobs: async () => { throw new Error("queue unavailable"); }
    }
  });

  const selected = await service.resolveJobTypes();

  assert.equal(selected.includes("company-directory-classification"), true);
  assert.equal(selected.includes("web-corpus-frontier"), false);
});

test("ingest worker scheduling limits reads to the injected runtime owner types", async () => {
  const reads = [];
  const service = createService({
    jobTypes: ["ingest-materials", "industry-research-draft-reaudit"],
    persistentJobStore: {
      readRunnableJobs: async (query) => {
        reads.push(query);
        return [];
      },
      readJobSummaries: async () => []
    }
  });

  const selected = await service.resolveJobTypes();

  assert.deepEqual(reads[0].types, ["ingest-materials", "industry-research-draft-reaudit"]);
  assert.deepEqual(selected, ["ingest-materials", "industry-research-draft-reaudit"]);
});

test("ingest worker scheduling only promotes idle work after its wait budget", () => {
  const service = createService({
    idleJobMaxWaitMsByType: { "company-profile-remediation": 120000 }
  });
  const recent = service.resolveJobPriority({
    type: "company-profile-remediation",
    status: "queued",
    createdAt: "2026-08-01T23:59:00.000Z"
  }, 70);
  const overdue = service.resolveJobPriority({
    type: "company-profile-remediation",
    status: "queued",
    createdAt: "2026-08-01T23:57:59.000Z"
  }, 70);

  assert.equal(recent, 70);
  assert.equal(overdue, -100);
});

test("overdue idle work outranks even fully aged foreground work in the persisted scheduler", () => {
  const service = createService({
    idleJobMaxWaitMsByType: { "company-profile-remediation": 120000 }
  });
  const lifecycle = createPersistedJobLifecycle({
    activeJobs: new Map(),
    sanitizeProgressEvent: (value) => value,
    retainProgressEvents: (value) => value
  });
  const jobs = [{
    id: "old_ingest",
    type: "ingest-materials",
    status: "queued",
    createdAt: "2026-08-01T22:00:00.000Z"
  }, {
    id: "overdue_remediation",
    type: "company-profile-remediation",
    status: "queued",
    createdAt: "2026-08-01T23:57:59.000Z"
  }];
  const basePriority = (job) => job.type === "ingest-materials" ? 49 : 70;

  const scheduled = lifecycle.prioritizePersistedJobs(jobs, {
    nowMs: Date.parse("2026-08-02T00:00:00.000Z"),
    jobPriority: (job) => service.resolveJobPriority(job, basePriority(job))
  });

  assert.equal(scheduled[0].id, "overdue_remediation");
});

test("ingest worker rotates one overdue idle family while keeping foreground eligible", async () => {
  const jobs = [{
    id: "job_ingest",
    type: "ingest-materials",
    status: "queued",
    createdAt: "2026-08-01T23:59:50.000Z"
  }, {
    id: "job_cleanup",
    type: "source-vector-cleanup",
    status: "queued",
    createdAt: "2026-08-01T23:55:00.000Z"
  }, {
    id: "job_remediation",
    type: "company-profile-remediation",
    status: "queued",
    createdAt: "2026-08-01T23:55:00.000Z"
  }];
  const service = createService({
    persistentJobStore: { readRunnableJobs: async () => jobs },
    idleJobMaxWaitMsByType: {
      "source-vector-cleanup": 120000,
      "company-profile-remediation": 120000
    }
  });

  const first = await service.resolveJobTypes();
  const second = await service.resolveJobTypes();

  assert.equal(first.includes("ingest-materials"), true);
  assert.equal(second.includes("ingest-materials"), true);
  assert.equal(first.filter((type) => IDLE_ONLY_JOB_TYPES.includes(type)).length, 1);
  assert.equal(second.filter((type) => IDLE_ONLY_JOB_TYPES.includes(type)).length, 1);
  assert.notEqual(
    first.find((type) => IDLE_ONLY_JOB_TYPES.includes(type)),
    second.find((type) => IDLE_ONLY_JOB_TYPES.includes(type))
  );
});

test("ingest worker emits a structured heartbeat and overdue queue audit", async () => {
  const logs = [];
  const audits = [];
  const jobs = [{
    id: "job_stalled",
    type: "ingest-materials",
    status: "queued",
    createdAt: "2026-08-01T23:54:00.000Z"
  }, {
    id: "job_running",
    type: "ingest-materials",
    status: "running",
    createdAt: "2026-08-01T23:59:00.000Z"
  }];
  const service = createService({
    lifecycle: {
      activeCount: () => 1,
      cleanup: async () => ({ staleJobs: 0 })
    },
    persistentJobStore: {
      readRunnableJobs: async () => jobs,
      readJobSummaries: async () => []
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    queueWarningMs: 5 * 60 * 1000,
    getWorkerSchedulingStatus: () => ({ maintenanceRunning: true, maintenanceAgeMs: 60000, skippedPolls: 2 }),
    log: (message) => logs.push(message)
  });

  await service.resolveJobTypes();

  assert.match(logs[0], /poll-status active=1 queued=1 running=1 oldest_queue_ms=360000 overdue_types=1/);
  assert.match(logs[1], /queue-overdue warning_ms=300000 types=ingest-materials:360000/);
  assert.deepEqual(audits.map((item) => item.type), ["ingest.queue.metrics", "ingest.queue.overdue"]);
  assert.equal(audits[1].detail.jobTypes[0].type, "ingest-materials");
  assert.deepEqual(audits[0].detail.worker, { maintenanceRunning: true, maintenanceAgeMs: 60000, skippedPolls: 2 });
});

function createService(overrides = {}) {
  return createIngestWorkerSchedulingService({
    lifecycle: {
      cleanup: async () => ({ staleJobs: 0 })
    },
    persistentJobStore: { readJobs: async () => [] },
    staleRunningMs: 600000,
    staleCleanupIntervalMs: 60000,
    sourceVectorCleanupMaxWaitMs: 120000,
    idleJobMaxWaitMsByType: {},
    now: () => "2026-08-02T00:00:00.000Z",
    reportError: () => {},
    log: () => {},
    ...overrides
  });
}

test("ingest worker warns only after a deferred retry becomes overdue", async () => {
  let clock = "2026-09-14T07:24:00Z";
  const logs = [], audits = [];
  const service = createService({
    now: () => clock,
    persistentJobStore: {
      readRunnableJobs: async () => [{ id: "deferred", type: "company-profile-remediation", status: "queued",
        createdAt: "2026-09-14T02:48:36Z", payload: { notBefore: "2026-09-14T08:48:36Z" } }],
      readJobSummaries: async () => []
    },
    log: message => logs.push(message),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  await service.resolveJobTypes();
  assert.match(logs[0], /queued=1 running=0 oldest_queue_ms=0 overdue_types=0 runnable_queued=0 deferred=1/);
  assert.deepEqual(audits.map(x => x.type), ["ingest.queue.metrics"]);
  clock = "2026-09-14T08:48:36Z";
  await service.resolveJobTypes();
  assert.equal(audits.some(x => x.type === "ingest.queue.overdue"), false);
  clock = "2026-09-14T08:53:36Z";
  await service.resolveJobTypes();
  assert.match(logs.at(-1), /queue-overdue warning_ms=300000 types=company-profile-remediation:300000/);
  assert.equal(audits.at(-1).type, "ingest.queue.overdue");
});


test("queue read failures emit unavailable evidence, never a zero queue, and busy observations are throttled", async () => {
  const audits = []; let reads = 0;
  const service = createService({ persistentJobStore: { readRunnableJobs: async () => { reads++; throw new Error("database unavailable"); } },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }) });
  await service.observeQueueIfDue(); await service.observeQueueIfDue();
  assert.equal(reads, 1);
  assert.deepEqual(audits.map(item => item.type), ["ingest.queue.metrics_unavailable"]);
  assert.equal(audits[0].detail.jobTypes, undefined);
});

test("failed terminal history and bounded active samples are explicit in metric coverage", async () => {
  const audits = [];
  const service = createService({ persistentJobStore: {
    readRunnableJobs: async () => Array.from({ length: 500 }, (_, i) => ({ id: String(i), type: "ingest-materials", status: "queued" })),
    readJobSummaries: async () => { throw new Error("history unavailable"); }
  }, appendAuditEvent: async (type, detail) => audits.push({ type, detail }) });
  await service.observeQueueIfDue();
  const coverage = audits.find(item => item.type === "ingest.queue.metrics").detail.coverage;
  assert.equal(coverage.activeMayBeTruncated, true);
  assert.equal(coverage.terminalHistoryAvailable, false);
  assert.equal(coverage.terminalHistoryErrorCode, "QUEUE_HISTORY_UNAVAILABLE");
});


test("failed audit persistence is reported and does not prevent job selection", async () => {
  const errors = [];
  const service = createService({ persistentJobStore: { readRunnableJobs: async () => [], readJobSummaries: async () => [] },
    appendAuditEvent: async () => { throw new Error("audit unavailable"); }, reportError: error => errors.push(error.message) });
  const types = await service.resolveJobTypes();
  assert.ok(types.length > 0);
  assert.deepEqual(errors, ["audit unavailable"]);
});

test("inspecting queue policy does not load job handlers or domain services", () => {
  const root = require.cache[require.resolve("../ingest/ingest-worker-scheduling-service.js")];
  const modules = new Set([root]);
  for (const current of modules) {
    for (const dependency of current.children) modules.add(dependency);
  }
  for (const path of [
    "../ingest/ingest-worker-job-runtime.js",
    "../entry/public.js",
    "../company/public.js",
    "../quality/public.js",
    "../crawler/web-corpus-frontier-job.js",
    "../qa/knowledge-gap-research-job.js",
    "../report/industry-research-draft-reaudit-service.js"
  ]) {
    assert.equal(modules.has(require.cache[require.resolve(path)]), false, path);
  }
});
