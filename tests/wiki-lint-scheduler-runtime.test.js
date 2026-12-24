"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createWikiLintSchedulerRuntime } = require("../quality/wiki-lint-scheduler-runtime.js");

function config(overrides = {}) {
  return {
    enabled: true,
    runOnStart: false,
    intervalMs: 60_000,
    startDelayMs: 1_000,
    busyRetryMs: 5_000,
    failureRetryMs: 10_000,
    ...overrides
  };
}

test("wiki lint scheduler runs the shared service and schedules the next interval", async () => {
  const timers = [];
  const payloads = [];
  const scheduler = createWikiLintSchedulerRuntime({
    getRuntime: async () => ({
      wikiLintIdleGate: { checkIdle: async () => ({ idle: true }) },
      wikiLintService: {
        runLint: async (payload) => {
          payloads.push(payload);
          return { health: { open: 0 }, summary: { autoApplySucceeded: 1, remediation: {} } };
        }
      }
    }),
    readConfig: async () => config({ remediate: true, remediationAutoApply: false }),
    setTimer: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimer: () => {},
    logger: { info: () => {}, error: () => {} }
  });

  const result = await scheduler.runOnce("manual");

  assert.equal(result.health.open, 0);
  assert.equal(payloads[0].reason, "manual");
  assert.equal(payloads[0].remediate, true);
  assert.equal(payloads[0].remediationAutoApply, false);
  assert.equal(timers.at(-1).delay, 60_000);
  await scheduler.close();
});

test("wiki lint scheduler defers while another high-cost worker is busy", async () => {
  const timers = [];
  let lintRuns = 0;
  const scheduler = createWikiLintSchedulerRuntime({
    getRuntime: async () => ({
      wikiLintIdleGate: { checkIdle: async () => ({ idle: false, reason: "radar-running" }) },
      wikiLintService: { runLint: async () => { lintRuns += 1; } }
    }),
    readConfig: async () => config(),
    setTimer: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimer: () => {},
    logger: { info: () => {}, error: () => {} }
  });

  const result = await scheduler.runOnce("manual");

  assert.equal(result.reason, "busy");
  assert.equal(lintRuns, 0);
  assert.equal(timers[0].delay, 5_000);
  await scheduler.close();
});

test("wiki lint scheduler close waits for the active run", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let closed = false;
  const scheduler = createWikiLintSchedulerRuntime({
    getRuntime: async () => ({
      wikiLintIdleGate: { checkIdle: async () => ({ idle: true }) },
      wikiLintService: { runLint: async () => gate }
    }),
    readConfig: async () => config(),
    logger: { info: () => {}, error: () => {} }
  });
  const run = scheduler.runOnce("manual");
  const close = scheduler.close().then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);
  release({ health: {}, summary: { remediation: {} } });
  await Promise.all([run, close]);
  assert.equal(closed, true);
});
