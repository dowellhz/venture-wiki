const assert = require("node:assert/strict");
const test = require("node:test");

test("US company radar worker processes existing candidates and skips scan inside interval", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const calls = [];
  let released = false;
  const tick = createUsCompanyRadarWorkerTick({
    now: () => Date.parse("2026-07-09T00:30:00.000Z"),
    workerStartedAt: Date.parse("2026-07-09T00:00:00.000Z"),
    acquireRunLock: async () => async () => {
      released = true;
    },
    log: (message) => calls.push(["log", message]),
    setRuntimeConfig: (config) => calls.push(["config", config]),
    adminService: {
      getStatus: async () => ({
        config: { enabled: "1", autoEnrichEnabled: "1", intervalHours: "12" },
        latestRun: { finishedAt: "2026-07-09T00:00:00.000Z" },
        metrics: { total: 1 }
      }),
      runAction: async (payload) => {
        calls.push(["action", payload.action, payload.reason]);
        return { message: "processed" };
      },
      runManualScan: async () => {
        calls.push(["scan"]);
        return {};
      }
    }
  });

  await tick.runIfDue("interval");

  assert.equal(released, true);
  assert.deepEqual(calls.filter((call) => call[0] === "action"), [
    ["action", "recover-candidates", "interval"],
    ["action", "process-discovery-events", "interval"],
    ["action", "process-existing", "interval"]
  ]);
  assert.equal(calls.some((call) => call[0] === "scan"), false);
  assert(calls.some((call) => call[1]?.startsWith?.("scan-skip reason=interval")));
});

test("US company radar worker reconciles missing relation tasks during housekeeping", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const calls = [];
  const tick = createUsCompanyRadarWorkerTick({
    now: () => Date.parse("2026-07-09T00:30:00.000Z"),
    workerStartedAt: Date.parse("2026-07-09T00:00:00.000Z"),
    acquireRunLock: async () => async () => {},
    relationProjectionService: {
      reconcileMissingUsCompanies: async (options) => {
        calls.push(["relations", options]);
        return { ok: true, enqueued: 169 };
      }
    },
    adminService: {
      getStatus: async () => ({
        config: { enabled: "1", autoEnrichEnabled: "0", autoPublishEnabled: "0", intervalHours: "12" },
        latestRun: { finishedAt: "2026-07-09T00:00:00.000Z" }
      }),
      runAction: async ({ action }) => {
        calls.push(["action", action]);
        return {};
      },
      runManualScan: async () => ({ latestRun: {} })
    }
  });

  await tick.runIfDue("relations");

  assert.deepEqual(calls.filter((call) => call[0] === "relations"), [["relations", {
    actor: "US radar worker",
    limit: 500
  }]]);
});

test("US company radar worker throttles empty housekeeping between scans", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const actions = [];
  let nowMs = Date.parse("2026-07-09T00:30:00.000Z");
  const tick = createUsCompanyRadarWorkerTick({
    now: () => nowMs,
    workerStartedAt: Date.parse("2026-07-09T00:00:00.000Z"),
    housekeepingIntervalMs: 15 * 60 * 1000,
    acquireRunLock: async () => async () => {},
    adminService: {
      getStatus: async () => ({
        config: { enabled: "1", autoEnrichEnabled: "1", intervalHours: "12" },
        latestRun: { finishedAt: "2026-07-09T00:00:00.000Z" }
      }),
      runAction: async ({ action }) => {
        actions.push(action);
        return {};
      },
      runManualScan: async () => ({ latestRun: {} })
    }
  });

  await tick.runIfDue("first");
  nowMs += 60 * 1000;
  await tick.runIfDue("second");
  assert.deepEqual(actions, [
    "recover-candidates",
    "process-discovery-events",
    "process-existing"
  ]);

  nowMs += 15 * 60 * 1000;
  await tick.runIfDue("third");
  assert.equal(actions.length, 6);
});

test("US company radar worker runs scan when config changed after latest run", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const calls = [];
  let statusCalls = 0;
  let released = false;
  const tick = createUsCompanyRadarWorkerTick({
    now: () => Date.parse("2026-07-09T13:00:00.000Z"),
    workerStartedAt: Date.parse("2026-07-09T00:00:00.000Z"),
    acquireRunLock: async (reason) => {
      calls.push(["lock", reason]);
      return async () => {
        released = true;
      };
    },
    log: (message) => calls.push(["log", message]),
    setRuntimeConfig: (config) => calls.push(["config", config]),
    adminService: {
      getStatus: async () => {
        statusCalls += 1;
        return {
          config: { enabled: "1", autoEnrichEnabled: "0", autoPublishEnabled: "0", intervalHours: "12" },
          latestRun: { finishedAt: "2026-07-09T00:00:00.000Z" },
          configUpdatedAt: "2026-07-09T01:00:00.000Z",
          metrics: { total: 1 }
        };
      },
      runAction: async () => {
        calls.push(["action"]);
        return {};
      },
      runManualScan: async (payload) => {
        calls.push(["scan", payload.reason]);
        return { latestRun: { found: 2 } };
      }
    }
  });

  await tick.runIfDue("interval");

  assert.equal(statusCalls, 2);
  assert.equal(released, true);
  assert.deepEqual(calls.filter((call) => call[0] === "lock"), [
    ["lock", "interval:config-updated"],
    ["lock", "interval:discovery-events"]
  ]);
  assert.deepEqual(calls.filter((call) => call[0] === "scan"), [["scan", "interval:config-updated"]]);
  assert.deepEqual(calls.filter((call) => call[0] === "action"), [["action"], ["action"]]);
});

test("US radar worker skips disabled config and always closes tick lifecycle", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const logs = [];
  const tick = createUsCompanyRadarWorkerTick({
    now: () => 1000,
    log: (message) => logs.push(message),
    adminService: {
      getStatus: async () => ({ config: { enabled: "0" }, metrics: null })
    }
  });
  await tick.runIfDue("disabled");
  assert.equal(tick.isRunning(), false);
  assert(logs.includes("skip reason=disabled disabled"));
  assert(logs.some((message) => message.startsWith("tick-finish reason=disabled")));
});

test("US radar worker still reconciles relation tasks while discovery is disabled", async () => {
  let reconciled = 0;
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const tick = createUsCompanyRadarWorkerTick({
    now: () => 1000,
    relationProjectionService: {
      reconcileMissingUsCompanies: async () => {
        reconciled += 1;
        return { ok: true, enqueued: 1 };
      }
    },
    adminService: {
      getStatus: async () => ({ config: { enabled: "0" } })
    }
  });

  await tick.runIfDue("disabled-relations");

  assert.equal(reconciled, 1);
});

test("US radar worker skips overlapping ticks while status is pending", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const logs = [];
  let resolveStatus;
  const pendingStatus = new Promise((resolve) => {
    resolveStatus = resolve;
  });
  const tick = createUsCompanyRadarWorkerTick({
    log: (message) => logs.push(message),
    adminService: { getStatus: async () => pendingStatus }
  });
  const first = tick.runIfDue("first");
  await Promise.resolve();
  await tick.runIfDue("overlap");
  resolveStatus({ config: { enabled: "0" } });
  await first;
  assert(logs.some((message) => message.startsWith("tick-skip reason=overlap")));
});

test("US radar worker skips existing processing when automation is disabled and scans when due", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const calls = [];
  const tick = createUsCompanyRadarWorkerTick({
    now: () => Date.parse("2026-07-10T14:00:00.000Z"),
    workerStartedAt: Date.parse("2026-07-10T00:00:00.000Z"),
    log: (message) => calls.push(["log", message]),
    acquireRunLock: async () => async () => calls.push(["release"]),
    adminService: {
      getStatus: async () => ({
        config: { enabled: "1", autoEnrichEnabled: "0", autoPublishEnabled: "0", autoLinkEnabled: "0", intervalHours: "12" },
        latestRun: { finishedAt: "2026-07-10T00:00:00.000Z" }
      }),
      runManualScan: async () => ({ latestRun: {} })
    }
  });
  await tick.runIfDue("due");
  assert(calls.some((call) => call[1] === "processed-existing-skip reason=due automation-disabled"));
  assert.deepEqual(calls.filter((call) => call[0] === "release"), [["release"]]);
});

test("US radar worker handles unavailable locks and releases locks after scan failures", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  let released = 0;
  let lockAvailable = false;
  const tick = createUsCompanyRadarWorkerTick({
    acquireRunLock: async () => lockAvailable ? async () => {
      released += 1;
    } : null,
    adminService: {
      getStatus: async () => ({ config: {} }),
      runManualScan: async () => {
        throw new Error("scan failed");
      }
    }
  });
  await tick.runOnce("locked");
  assert.equal(tick.isRunning(), false);
  lockAvailable = true;
  await assert.rejects(tick.runOnce("failure"), /scan failed/);
  assert.equal(released, 1);
  assert.equal(tick.isRunning(), false);
});

test("US radar worker stopping state blocks ticks and direct scans", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  let locks = 0;
  const logs = [];
  const tick = createUsCompanyRadarWorkerTick({
    log: (message) => logs.push(message),
    acquireRunLock: async () => {
      locks += 1;
      return async () => {};
    },
    adminService: { getStatus: async () => ({ config: {} }) }
  });
  tick.markStopping();
  await tick.runIfDue("stopping");
  await tick.runOnce("stopping");
  assert.equal(locks, 0);
  assert(logs.some((message) => message.includes("stopping=true")));
});

test("US radar worker automation and metric helpers cover all flags and empty values", async () => {
  const { formatMetrics, hasCandidateProcessingDemand, shouldProcessExistingCandidates } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  assert.equal(shouldProcessExistingCandidates({ autoPublishEnabled: "1" }), true);
  assert.equal(shouldProcessExistingCandidates({ autoLinkEnabled: "1" }), true);
  assert.equal(shouldProcessExistingCandidates({}), false);
  assert.equal(hasCandidateProcessingDemand({ metrics: { active: 0 } }), false);
  assert.equal(hasCandidateProcessingDemand({ metrics: { active: 1 } }), true);
  assert.equal(hasCandidateProcessingDemand({}), true);
  assert.equal(formatMetrics(null), "{}");
  assert.equal(formatMetrics("bad"), "{}");
  assert.deepEqual(JSON.parse(formatMetrics({ total: 0, failed: 2 })), {
    totalCandidates: 0,
    directoryItems: "",
    discovered: "",
    enriched: "",
    published: "",
    archived: "",
    failed: 2
  });
  assert.deepEqual(JSON.parse(formatMetrics({
    total: 285,
    totalCandidates: 80,
    directoryItemCount: 284,
    published: 76
  })), {
    totalCandidates: 80,
    directoryItems: 284,
    discovered: "",
    enriched: "",
    published: 76,
    archived: "",
    failed: ""
  });
});

test("US radar worker does not enqueue candidate processing without active candidates", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  let enqueued = 0;
  const logs = [];
  const tick = createUsCompanyRadarWorkerTick({
    now: () => Date.parse("2026-07-09T00:30:00.000Z"),
    workerStartedAt: Date.parse("2026-07-09T00:00:00.000Z"),
    log: (message) => logs.push(message),
    acquireRunLock: async () => async () => {},
    processingQueue: {
      enqueue: async () => { enqueued += 1; },
      drain: async () => {}
    },
    adminService: {
      getStatus: async () => ({
        config: { enabled: "1", autoEnrichEnabled: "1", intervalHours: "12" },
        latestRun: { finishedAt: "2026-07-09T00:00:00.000Z" },
        metrics: { active: 0, totalCandidates: 12, published: 12 }
      }),
      runAction: async () => ({}),
      runManualScan: async () => ({ latestRun: {} })
    }
  });

  await tick.runIfDue("idle");

  assert.equal(enqueued, 0);
  assert(logs.includes("processed-existing-skip reason=idle no-active-candidates"));
});

test("the evidence archive can run on its cadence while a prior publication batch is still active", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  let nowMs = Date.parse("2026-11-25T08:00:00Z");
  let archives = 0;
  let finishPublication;
  let notifyStart;
  const publication = new Promise(resolve => { finishPublication = resolve; });
  const started = new Promise(resolve => { notifyStart = resolve; });
  const tick = createUsCompanyRadarWorkerTick({
    now: () => nowMs,
    adminService: {
      getWorkerStatus: async () => ({ config: { enabled: "1", intervalHours: "12" } }),
      archiveExpiredEvidence: async () => { archives += 1; return { archived: 0, skipped: 0 }; }
    },
    processingQueue: { drain: async () => { notifyStart(); await publication; } }
  });

  const first = tick.runIfDue("startup");
  await started;
  assert.equal(archives, 1);
  await tick.runIfDue("interval");
  assert.equal(archives, 1);
  nowMs += 15 * 60 * 1000;
  await tick.runIfDue("interval");
  assert.equal(archives, 2);
  tick.markStopping();
  finishPublication();
  await first;
});

test("generation defers heavy scheduled work while heartbeat and evidence archive continue", async () => {
  const { createUsCompanyRadarWorkerTick } = await import("../us-company/worker/us-company-radar-worker-tick.mjs");
  const calls = [];
  const tick = createUsCompanyRadarWorkerTick({
    adminService: {
      recordWorkerHeartbeat: async () => calls.push("heartbeat"),
      getWorkerStatus: async () => ({ config: { enabled: "1" }, latestRun: { status: "running" } }),
      archiveExpiredEvidence: async () => { calls.push("archive"); return { ok: true }; },
      runAction: () => assert.fail("housekeeping overlaps generation")
    },
    acquireRunLock: () => assert.fail("scan overlaps generation"),
    processingQueue: { isBusy: () => true, drain: () => assert.fail("duplicate drain") }
  });
  await tick.runIfDue("interval");
  assert.deepEqual(calls.sort(), ["archive", "heartbeat"]);
});
