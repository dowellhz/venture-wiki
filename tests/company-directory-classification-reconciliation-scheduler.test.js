"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyDirectoryClassificationReconciliationScheduler
} = require("../company/company-directory-classification-reconciliation-scheduler.js");

test("company directory classification scheduler runs immediately and then on its interval", async () => {
  let nowMs = Date.parse("2026-07-29T08:00:00.000Z");
  let reconciliations = 0;
  const logs = [];
  const scheduler = createCompanyDirectoryClassificationReconciliationScheduler({
    reconciler: {
      reconcile: async () => {
        reconciliations += 1;
        return { ok: true, targets: 3, queued: 2 };
      }
    },
    intervalMs: 60_000,
    now: () => new Date(nowMs).toISOString(),
    log: (message) => logs.push(message)
  });

  await scheduler.runIfDue();
  await scheduler.runIfDue();
  nowMs += 60_000;
  await scheduler.runIfDue();

  assert.equal(reconciliations, 2);
  assert.equal(logs.length, 2);
});

test("company directory classification scheduler contains failures for the worker poll loop", async () => {
  const errors = [];
  const scheduler = createCompanyDirectoryClassificationReconciliationScheduler({
    reconciler: {
      reconcile: async () => ({ ok: false, error: "database unavailable" })
    },
    reportError: (error) => errors.push(error.message)
  });

  const result = await scheduler.runIfDue();

  assert.equal(result.ok, false);
  assert.deepEqual(errors, ["database unavailable"]);
});

test("company directory classification scheduler logs checkpoint-only recovery", async () => {
  const logs = [];
  const scheduler = createCompanyDirectoryClassificationReconciliationScheduler({
    reconciler: {
      reconcile: async () => ({ ok: true, targets: 2, queued: 0, recovered: 2 })
    },
    log: (message) => logs.push(message)
  });

  await scheduler.runIfDue();

  assert.deepEqual(logs, ["company classifications queued: 0; recovered=2; pending=2"]);
});
