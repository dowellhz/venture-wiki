const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createIngestWorkerService,
  formatDuration,
  isMaterialVectorIndexJob,
  isPersonCeoEnrichmentJob,
  isServerOwnedRunningFeishuJob,
  isWikiLintJob
} = require("../ingest/ingest-worker-service.js");
const { VECTOR_INDEX_JOB_TYPE } = require("../ingest/material/material-vector-index-job.js");
const { WIKI_LINT_JOB_TYPE } = require("../ingest/ingest-auto-lint-job.js");
const { SOURCE_VECTOR_CLEANUP_JOB_TYPE } = require("../entry/source-vector-cleanup-job.js");
const {
  COMPANY_PROFILE_REMEDIATION_JOB_TYPE
} = require("../company/company-profile-remediation-job.js");

function minimalLifecycle() {
  return {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    isAbortError: () => false,
    markForResume: async () => ({ ok: true }),
    resume: async () => ({ ok: true, resumed: [], staleJobs: [] }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  };
}

function createWorkerFixture(overrides = {}) {
  const calls = [];
  const lifecycle = overrides.lifecycle || minimalLifecycle();
  const worker = createIngestWorkerService({
    lifecycle,
    persistentJobStore: { readJobs: async () => [] },
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    entryVersionApiService: { recordEntryVersionFromState: async (...args) => calls.push(["version", ...args]) },
    personCeoEnrichmentService: { enrichPersonFromJob: async (...args) => ({ ok: true, args }) },
    wikiLintService: null,
    materialVectorIndexer: {},
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async () => ({ ok: true, vectorIndex: { documents: 1, chunks: 2 } }),
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    log: (message) => calls.push(["log", message]),
    reportError: (error) => calls.push(["error", error.message]),
    ...overrides
  });
  return { worker, calls, lifecycle };
}

test("ingest worker starts after cleanup failure and schedules polling", async () => {
  let scheduled;
  const fixture = createWorkerFixture({
    lifecycle: { ...minimalLifecycle(), cleanup: async () => { throw new Error("cleanup failed"); } },
    loadEnvFile: async (...args) => fixture.calls.push(["env", ...args]),
    envFile: ".env.test",
    pollMs: 123,
    concurrency: 2,
    setTimer: (callback, ms) => { scheduled = { callback, ms }; return "timer"; }
  });
  await fixture.worker.start();
  assert.equal(scheduled.ms, 123);
  assert.equal(fixture.calls.some(([type, message]) => type === "error" && message === "cleanup failed"), true);
  assert.equal(fixture.calls.some(([type]) => type === "env"), true);
  assert.match(fixture.calls.find(([type, message]) => type === "log" && message.startsWith("started"))[1], /concurrency=2/);
});

test("ingest worker requeues expired leases before startup cleanup can fail them", async () => {
  const order = [];
  const now = "2026-09-30T08:00:00.000Z";
  const fixture = createWorkerFixture({
    lifecycle: {
      ...minimalLifecycle(),
      cleanup: async () => {
        order.push("cleanup");
        return { ok: true, staleJobs: 0 };
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "job_company_ceo_recovery_crashed",
        type: "company-ceo-recovery",
        status: "running",
        version: 5,
        leaseExpiresAt: "2026-09-30T07:59:59.000Z"
      }],
      requeueJob: async (jobId, options) => {
        order.push("requeue");
        assert.equal(jobId, "job_company_ceo_recovery_crashed");
        assert.equal(options.expectedVersion, 5);
        assert.equal(options.shutdownReason, "lease-expired");
        return { id: jobId, status: "queued" };
      }
    },
    now: () => now,
    setTimer: () => "timer"
  });

  await fixture.worker.start();

  assert.deepEqual(order.slice(0, 2), ["requeue", "cleanup"]);
  assert.equal(fixture.calls.some(([, message]) => message === "expired jobs requeued: 1"), true);
});

test("ingest worker resolves read failures and reports resumed and stale jobs", async () => {
  const fixture = createWorkerFixture({
    lifecycle: {
      ...minimalLifecycle(),
      resume: async (_factory, options) => {
        assert.equal(options.maxResume, 1);
        assert.equal(options.demoteDeferredRunning, true);
        assert.equal(options.shouldDeferRunningJob({ status: "running", id: "job_feishu_1", payload: { channel: "飞书" } }), false);
        return { resumed: ["a"], staleJobs: ["b"] };
      }
    },
    persistentJobStore: { readJobs: async () => { throw new Error("read failed"); } }
  });
  await fixture.worker.poll();
  assert.equal(fixture.calls.some(([type, message]) => type === "error" && message === "read failed"), true);
  assert.equal(fixture.calls.some(([, message]) => message === "resumed jobs: a"), true);
  assert.equal(fixture.calls.some(([, message]) => message === "stale jobs failed: b"), true);
});

test("ingest worker fills remaining capacity without double-counting active jobs", async () => {
  let resumeOptions = null;
  const fixture = createWorkerFixture({
    concurrency: 2,
    lifecycle: {
      ...minimalLifecycle(),
      activeCount: () => 1,
      resume: async (_factory, options) => {
        resumeOptions = options;
        return { ok: true, resumed: [], staleJobs: [] };
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "job_waiting",
        type: "ingest-materials",
        status: "queued",
        payload: { entryType: "公司" }
      }]
    }
  });

  await fixture.worker.poll();

  assert.equal(resumeOptions.maxResume, 2);
});

test("ingest worker cleans stale persisted jobs even when execution capacity is full", async () => {
  let nowMs = Date.parse("2026-08-02T05:00:00.000Z");
  const cleanupOptions = [];
  const requeuedJobs = [];
  const fixture = createWorkerFixture({
    lifecycle: {
      ...minimalLifecycle(),
      activeCount: () => 1,
      cleanup: async (options) => {
        cleanupOptions.push(options);
        return { ok: true, staleJobs: 1 };
      },
      resume: async () => {
        throw new Error("resume must wait for execution capacity");
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "expired-radar",
        type: "ingest-materials",
        status: "running",
        version: 7,
        leaseExpiresAt: "2026-08-02T04:59:59.000Z"
      }, {
        id: "active-radar",
        type: "ingest-materials",
        status: "running",
        version: 2,
        leaseExpiresAt: "2026-08-02T05:05:00.000Z"
      }, {
        id: "job_feishu_expired",
        type: "ingest-materials",
        status: "running",
        version: 3,
        leaseExpiresAt: "2026-08-02T04:59:59.000Z",
        payload: { channel: "飞书" }
      }],
      requeueJob: async (...args) => {
        requeuedJobs.push(args);
        return { id: args[0], status: "queued" };
      }
    },
    concurrency: 1,
    staleRunningMs: 10 * 60 * 1000,
    staleCleanupIntervalMs: 60 * 1000,
    now: () => new Date(nowMs).toISOString()
  });

  await fixture.worker.poll();
  assert.equal(cleanupOptions.length, 0);

  nowMs += 60 * 1000;
  await fixture.worker.poll();

  assert.deepEqual(cleanupOptions, [{
    staleRunningMs: 10 * 60 * 1000,
    nowMs
  }]);
  assert.deepEqual(requeuedJobs, [["expired-radar", {
    expectedVersion: 7,
    updatedAt: "2026-08-02T05:01:00.000Z",
    shutdownAt: "2026-08-02T05:01:00.000Z",
    shutdownReason: "lease-expired"
  }]]);
  assert.equal(fixture.calls.some(([, message]) => message === "stale jobs cleaned: 1"), true);
  assert.equal(fixture.calls.some(([, message]) => message === "expired jobs requeued: 1"), true);
});

test("ingest worker creates vector, person and unsupported runners", async () => {
  const progress = [];
  let vectorResult = { ok: true, vectorIndex: { documents: 2, chunks: 3 } };
  const fixture = createWorkerFixture({
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async (options) => {
      assert.equal(await options.readSourceById("s1"), undefined);
      assert.equal(await options.writeSourceVectorIndexState("s1", {}, {}), undefined);
      return vectorResult;
    }
  });
  const context = { reportProgress: (event) => progress.push(event) };
  let runner = fixture.worker.createRunner({ id: "v1", type: VECTOR_INDEX_JOB_TYPE, payload: { companyName: "Acme", archivePath: "/archive" } });
  assert.equal((await runner(context)).ok, true);
  assert.equal(progress.at(-1).status, "success");
  vectorResult = { ok: false, vectorIndex: { error: "failed" } };
  await fixture.worker.createRunner({ id: "v2", type: VECTOR_INDEX_JOB_TYPE, payload: { sourceId: "s1" } })(context);
  assert.equal(progress.at(-1).status, "failed");
  assert.equal(progress.at(-1).detail, "failed");

  const person = await fixture.worker.createRunner({ id: "p1", type: "person-enrichment", payload: { name: "Alice" } })(context);
  assert.equal(person.ok, true);
  assert.equal(person.args[0].jobId, "p1");
  assert.equal(fixture.worker.createRunner({ type: "unknown", payload: {} }), null);
  assert.equal(fixture.worker.createRunner({ type: "ingest-materials", payload: null }), null);
  assert.equal(fixture.worker.createRunner({ id: "job_feishu_report_1", type: "ingest-materials", status: "running", payload: { channel: "飞书" } }), null);
});

test("ingest worker delegates publication versioning to the ingest approval boundary", async () => {
  let result = { ok: false };
  const payloads = [];
  const fixture = createWorkerFixture({
    ingestService: { ingestMaterials: async (payload) => { payloads.push(payload); return result; } },
    isUsCompanyRadarPayload: () => false
  });
  const job = { id: "i1", type: "ingest-materials", payload: { actor: "actor" } };
  assert.equal((await fixture.worker.createRunner(job)({})).ok, false);
  assert.equal(fixture.calls.some(([type]) => type === "version"), false);
  result = { ok: true, entryId: "e1", updatedExisting: true };
  await fixture.worker.createRunner(job)({});
  assert.equal(fixture.calls.some(([type]) => type === "version"), false);
  assert.equal(payloads[1].versionSource, "ingest_worker");
});

test("ingest worker prepares person CEO enrichment on the original radar budget", async () => {
  const preparedContext = { marker: "budgeted", signal: new AbortController().signal };
  const seen = [];
  const fixture = createWorkerFixture({
    radarModelBudgetContextService: { preparePersonEnrichment: async (job, context) => {
      seen.push([job, context]);
      return { ok: true, context: preparedContext };
    } },
    personCeoEnrichmentService: { enrichPersonFromJob: async (payload, context) => ({ ok: true, payload, context }) }
  });
  const originalContext = { signal: new AbortController().signal,
    executionLease: { jobId: "person-job", leaseId: "lease" } };
  const result = await fixture.worker.createRunner({ id: "person-job", type: "person-ceo-enrichment",
    payload: { personId: "person", companyId: "company" } })(originalContext);
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0].payload.entryId, "company");
  assert.equal(seen[0][1], originalContext);
  assert.equal(result.context, preparedContext);
  assert.equal(result.payload.jobId, "person-job");
});

test("ingest worker requests recycle after completed jobs and shuts down when idle", async () => {
  const cleared = [];
  const exits = [];
  let delayed;
  let timerCallback;
  const lifecycle = minimalLifecycle();
  const fixture = createWorkerFixture({
    lifecycle,
    recycleAfterJobs: 1,
    setTimer: (callback) => { timerCallback = callback; return "timer"; },
    clearTimer: (timer) => cleared.push(timer),
    delay: (callback) => { delayed = callback; return { unref: () => fixture.calls.push(["unref"]) }; },
    closeResources: async () => fixture.calls.push(["close"]),
    exit: (code) => exits.push(code)
  });
  await fixture.worker.start();
  const runner = fixture.worker.createRunner({ id: "p1", type: "person-ceo-enrichment", payload: {} });
  await runner({});
  assert.equal(cleared.includes("timer"), true);
  assert.equal(fixture.calls.some(([type]) => type === "unref"), true);
  await delayed();
  assert.deepEqual(exits, [0]);
  await timerCallback();
  await fixture.worker.shutdown("again");
  assert.deepEqual(exits, [0]);
});

test("ingest worker retries recycle after the last overlapping job completes", async () => {
  const delayed = [];
  const exits = [];
  let activeCount = 1;
  const fixture = createWorkerFixture({
    lifecycle: { ...minimalLifecycle(), activeCount: () => activeCount },
    recycleAfterJobs: 1,
    setTimer: () => "timer",
    clearTimer: () => {},
    delay: (callback) => {
      delayed.push(callback);
      return { unref: () => {} };
    },
    exit: (code) => exits.push(code)
  });
  await fixture.worker.start();

  await fixture.worker.createRunner({ id: "p1", type: "person-ceo-enrichment", payload: {} })({});
  assert.equal(delayed.length, 1);
  await delayed.shift()();
  assert.deepEqual(exits, []);

  await fixture.worker.createRunner({ id: "p2", type: "person-ceo-enrichment", payload: {} })({});
  assert.equal(delayed.length, 1);
  activeCount = 0;
  await delayed.shift()();
  assert.deepEqual(exits, [0]);
});

test("ingest worker keeps checking recycle readiness after terminal persistence clears the last active job", async () => {
  const delayed = [];
  const exits = [];
  let activeCount = 1;
  const fixture = createWorkerFixture({
    lifecycle: { ...minimalLifecycle(), activeCount: () => activeCount },
    recycleAfterJobs: 1,
    recyclePollMs: 250,
    setTimer: () => "timer",
    clearTimer: () => {},
    delay: (callback, ms) => {
      delayed.push({ callback, ms });
      return { unref: () => {} };
    },
    exit: (code) => exits.push(code)
  });
  await fixture.worker.start();

  await fixture.worker.createRunner({ id: "p1", type: "person-ceo-enrichment", payload: {} })({});
  assert.equal(delayed.length, 1);
  assert.equal(delayed[0].ms, 250);

  await delayed.shift().callback();
  assert.deepEqual(exits, []);
  assert.equal(delayed.length, 1, "recycle check must reschedule while terminal persistence is still active");

  activeCount = 0;
  await delayed.shift().callback();
  assert.deepEqual(exits, [0]);
});

test("ingest worker shutdown reports cleanup errors and blocks future polls", async () => {
  let resumeCalls = 0;
  const fixture = createWorkerFixture({
    lifecycle: { ...minimalLifecycle(), markForResume: async () => { resumeCalls += 1; throw new Error("mark failed"); } },
    closeResources: async () => { throw new Error("close failed"); },
    exit: () => fixture.calls.push(["exit"])
  });
  await fixture.worker.shutdown("stop");
  await fixture.worker.poll();
  assert.equal(resumeCalls, 1);
  assert.deepEqual(fixture.calls.filter(([type]) => type === "error").map(([, message]) => message), ["mark failed", "close failed"]);
});

test("ingest worker priority and helper functions cover every job family", () => {
  const fixture = createWorkerFixture({ now: () => "2026-07-21T06:03:00.000Z" });
  assert.equal(fixture.worker.jobPriority({ type: "ingest-materials", payload: { entryType: "行业" } }), 0);
  assert.equal(fixture.worker.jobPriority({ id: "job_financing_radar_1", type: "ingest-materials", payload: { origin: "financing_radar" } }), 1);
  assert.equal(fixture.worker.jobPriority({ type: "person-ceo-enrichment", payload: {} }), 50);
  assert.equal(fixture.worker.jobPriority({ type: SOURCE_VECTOR_CLEANUP_JOB_TYPE, status: "queued", startedAt: "2026-07-21T06:02:00.000Z" }), 75);
  assert.equal(fixture.worker.jobPriority({ type: SOURCE_VECTOR_CLEANUP_JOB_TYPE, status: "queued", startedAt: "2026-07-21T06:01:00.000Z" }), -100);
  assert.equal(fixture.worker.jobPriority({ type: VECTOR_INDEX_JOB_TYPE, payload: {} }), 80);
  assert.equal(fixture.worker.jobPriority({ type: WIKI_LINT_JOB_TYPE, payload: {} }), 90);
  assert.equal(fixture.worker.jobPriority({ type: "other" }), 100);
  assert.equal(isMaterialVectorIndexJob({ type: VECTOR_INDEX_JOB_TYPE }), true);
  assert.equal(isMaterialVectorIndexJob(), false);
  assert.equal(isPersonCeoEnrichmentJob({ type: "person-enrichment" }), true);
  assert.equal(isPersonCeoEnrichmentJob(), false);
  assert.equal(isWikiLintJob({ type: WIKI_LINT_JOB_TYPE }), true);
  assert.equal(isWikiLintJob(), false);
  assert.equal(isServerOwnedRunningFeishuJob({ status: "queued", id: "job_feishu_1", payload: { channel: "飞书" } }), false);
  assert.equal(isServerOwnedRunningFeishuJob({ status: "running", id: "job_other", payload: { channel: "飞书" } }), false);
  assert.equal(formatDuration(0), "1 分钟");
  assert.equal(formatDuration(30 * 60000), "30 分钟");
  assert.equal(formatDuration(60 * 60000), "1 小时");
  assert.equal(formatDuration(90 * 60000), "1 小时 30 分钟");
});

test("ingest worker admits overdue source cleanup while foreground work is queued", async () => {
  let selectedTypes = [];
  const jobs = [{
    id: "job_ingest",
    type: "ingest-materials",
    status: "queued",
    startedAt: "2026-07-21T06:02:50.000Z"
  }, {
    id: "job_cleanup",
    type: SOURCE_VECTOR_CLEANUP_JOB_TYPE,
    status: "queued",
    startedAt: "2026-07-21T06:00:00.000Z"
  }];
  const fixture = createWorkerFixture({
    now: () => "2026-07-21T06:03:00.000Z",
    sourceVectorCleanupMaxWaitMs: 2 * 60 * 1000,
    persistentJobStore: { readRunnableJobs: async () => jobs },
    lifecycle: {
      ...minimalLifecycle(),
      resume: async (_factory, options) => {
        selectedTypes = options.types;
        return { resumed: [], staleJobs: [] };
      }
    }
  });

  await fixture.worker.poll();
  assert.equal(selectedTypes.includes("ingest-materials"), true);
  assert.equal(selectedTypes.includes(SOURCE_VECTOR_CLEANUP_JOB_TYPE), true);
});

test("ingest worker gives overdue remediation one turn ahead of queued radar work", async () => {
  let selectedTypes = [];
  let selectedPriority;
  const remediation = {
    id: "job_company_remediation_1",
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    status: "queued",
    startedAt: "2026-07-26T06:00:00.000Z",
    payload: { entryId: "entry_1", notBefore: "" }
  };
  const jobs = [{
    id: "job_financing_radar_1",
    type: "ingest-materials",
    status: "queued",
    startedAt: "2026-07-26T06:02:50.000Z",
    payload: { origin: "financing_radar", entryType: "公司" }
  }, remediation];
  const fixture = createWorkerFixture({
    now: () => "2026-07-26T06:03:00.000Z",
    persistentJobStore: { readRunnableJobs: async () => jobs },
    lifecycle: {
      ...minimalLifecycle(),
      resume: async (_factory, options) => {
        selectedTypes = options.types;
        selectedPriority = options.jobPriority;
        return { resumed: [], staleJobs: [] };
      }
    }
  });

  await fixture.worker.poll();

  assert.equal(selectedTypes.includes(COMPANY_PROFILE_REMEDIATION_JOB_TYPE), true);
  assert.equal(selectedPriority(remediation), -100);
  assert.equal(selectedPriority(jobs[0]), 1);
  assert.ok(selectedPriority(remediation) < selectedPriority(jobs[0]));
});
