"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingRadarScanDispatcher } = require("../radar-company/financing-radar-scan-dispatcher.js");

test("budget connection outage reaches the dispatcher without initializing a ledger or executing discovery", async () => {
  const { createPostgresRadarModelBudgetStore } = require("../storage/postgres/radar/postgres-radar-model-budget-store.js");
  const { createFinancingModelBudgetSessionService } = require("../radar-company/financing-model-budget-session-service.js");
  const { createFinancingScanModelBudgetContextService } = require("../radar-company/financing-scan-model-budget-context-service.js");
  const store = createPostgresRadarModelBudgetStore({ withClient: async () => {
    throw Object.assign(new Error("connection lost"), { code: "ECONNRESET" });
  } });
  const budgetSessions = createFinancingModelBudgetSessionService({ store,
    createBudgetService: () => assert.fail("cannot create budget from a failed read"),
    initializeCheckpoint: () => assert.fail("failed read is not a missing ledger") });
  const prepare = createFinancingScanModelBudgetContextService({ budgetSessions }).prepare;
  const dispatcher = createFinancingRadarScanDispatcher({ prepareBudget: prepare,
    scanJobs: { consumeOne: action => action({ id: "scan", leaseId: "lease" }) },
    runner: { isRunning: () => false, runOnce: () => assert.fail("cannot discover before budget confirmation") }
  });
  await assert.rejects(dispatcher.consumePending({}), { code: "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE" });
});

test("scheduled scans execute only after persistent enqueue and claim and retain job identity", async () => {
  const events = [];
  const job = { id: "stable-scan", payload: { reason: "interval" }, leaseId: "claimed" };
  const config = { enabled: true };
  const dispatcher = createFinancingRadarScanDispatcher({
    scanJobs: {
      enqueue: async payload => { events.push(payload.reason); return { ok: true, jobId: job.id }; },
      consumeOne: async run => { events.push("claim"); return run(job); }
    },
    runner: { isRunning: () => false, runOnce: async (reason, received, context) => {
      events.push("execute"); assert.equal(reason, "interval"); assert.equal(received, config);
      assert.equal(context.job, job); return { ok: true, found: 2 };
    } }
  });
  assert.equal((await dispatcher.runOnce("interval", config)).found, 2);
  assert.deepEqual(events, ["interval", "claim", "execute"]);
});

test("unconfirmed queue persistence cannot execute a scan", async () => {
  const dispatcher = createFinancingRadarScanDispatcher({
    scanJobs: { enqueue: async () => ({ ok: false }), consumeOne: async () => assert.fail("not queued") },
    runner: { isRunning: () => false }
  });
  await assert.rejects(dispatcher.runOnce("startup", {}), { code: "RADAR_SCAN_QUEUE_UNAVAILABLE" });
});

test("busy worker leaves queued work available and a restarted dispatcher consumes it", async () => {
  const job = { id: "retained", payload: { reason: "manual" } };
  let busy = true;
  const deps = {
    scanJobs: { enqueue: async () => ({ ok: true, jobId: job.id }), consumeOne: async run => run(job) },
    runner: { isRunning: () => busy, runOnce: async (reason, config, context) => {
      assert.equal(reason, "manual"); assert.equal(config.enabled, true); assert.equal(context.job.id, "retained");
      return { status: "completed" };
    } },
    readConfig: async () => ({ enabled: true })
  };
  assert.equal((await createFinancingRadarScanDispatcher(deps).runOnce("manual", {})).waiting, true);
  busy = false;
  assert.equal((await createFinancingRadarScanDispatcher(deps).consumePending()).status, "completed");
});

test("scan budget failure prevents discovery and prepared model context reaches the runner", async () => {
  const job = { id: "scan", leaseId: "lease" };
  const context = { modelCallBudget: {} };
  let allowed = false;
  let called = false;
  const dispatcher = createFinancingRadarScanDispatcher({
    scanJobs: { consumeOne: async run => run(job) },
    prepareBudget: async received => {
      assert.equal(received, job);
      return allowed ? { ok: true, context } : { ok: false, code: "RADAR_MODEL_BUDGET_UNAVAILABLE" };
    },
    runner: { isRunning: () => false, runOnce: async (_reason, _config, execution) => {
      called = true; assert.equal(execution.modelCallBudget, context.modelCallBudget); assert.equal(execution.job, job);
    } }
  });
  await assert.rejects(dispatcher.consumePending({}), { code: "RADAR_MODEL_BUDGET_UNAVAILABLE" });
  assert.equal(called, false);
  allowed = true;
  await dispatcher.consumePending({});
  assert.equal(called, true);
});

test("checkpoint and discovery share the exact captured crawler runtime", async () => {
  const runtime = { checkpointRevision: "revision-a", crawlerService: {} };
  const job = { id: "scan", leaseId: "lease" };
  let reads = 0;
  const dispatcher = createFinancingRadarScanDispatcher({
    scanJobs: { consumeOne: run => run(job) },
    getCrawlerRuntime: async () => { reads++; return runtime; },
    checkpoints: { open: (received, config) => {
      assert.equal(received, job);
      assert.equal(config.searchRuntimeRevision, "revision-a");
      return "checkpoint";
    } },
    runner: { isRunning: () => false, runOnce: async (_reason, _config, context) => {
      assert.equal(context.scanCrawlerRuntime, runtime);
      assert.equal(context.scanCheckpoint, "checkpoint");
    } }
  });
  await dispatcher.consumePending({ configuredSearchEnabled: true });
  assert.equal(reads, 1);
});
