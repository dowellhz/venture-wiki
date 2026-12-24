"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("US radar worker delays startup work while preserving its poll interval", async () => {
  const { createUsCompanyRadarWorkerSchedule } = await import("../us-company/worker/us-company-radar-worker-schedule.mjs");
  const calls = [];
  const schedule = createUsCompanyRadarWorkerSchedule({
    runIfDue: async (reason) => calls.push(["run", reason]),
    reportFailure: (error) => { throw error; },
    getPollMs: () => 60000,
    getStartupDelayMs: () => 45000,
    setTimeoutFn: (callback, delayMs) => { calls.push(["timeout", delayMs]); callback(); return 1; },
    setIntervalFn: (_callback, intervalMs) => { calls.push(["interval", intervalMs]); return 2; },
    clearIntervalFn: () => {}
  });

  schedule.schedule();
  await Promise.resolve();

  assert.deepEqual(calls, [
    ["timeout", 45000],
    ["run", "startup"],
    ["interval", 60000]
  ]);
});
