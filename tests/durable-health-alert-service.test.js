"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDurableHealthAlertService } = require("../operations/durable-health-alert-service.js");

test("health alert delivery retries after failure, cools down and records recovery across service restarts", async () => {
  let state = {};
  let time = 0;
  const deliveries = [];
  let fail = true;
  const options = { now: () => time, cooldownMs: 3600000,
    readState: async () => structuredClone(state), writeState: async (next) => { state = structuredClone(next); },
    acquireLease: async () => async () => {},
    deliver: async (event) => { if (fail) throw new Error("temporarily unavailable"); deliveries.push(event); } };
  const alert = { code: "source_consecutive_failures", sourceId: "rss", severity: "warning", consecutiveFailures: 4 };
  await createDurableHealthAlertService(options).reconcile([alert]);
  assert.equal(state["source_consecutive_failures:rss"].status, "pending");
  fail = false;
  time += 120000;
  await createDurableHealthAlertService(options).reconcile([{ ...alert, consecutiveFailures: 5 }]);
  assert.equal(deliveries.length, 1);
  await createDurableHealthAlertService(options).reconcile([alert]);
  assert.equal(deliveries.length, 1);
  await createDurableHealthAlertService(options).reconcile([]);
  assert.equal(deliveries[1].event, "recovered");
  await createDurableHealthAlertService(options).reconcile([]);
  assert.equal(deliveries.length, 2);
});
