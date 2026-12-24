const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DEFAULT_INTERVAL_MS,
  DEFAULT_RETRY_MS,
  normalizeWikiLintWorkerTiming,
  shouldScheduleIntervalAfterRun,
  shouldRetryAfterRunFailure
} = require("../quality/wiki-lint-worker-schedule.js");

test("wiki lint worker defaults to hourly completed-run interval", () => {
  const timing = normalizeWikiLintWorkerTiming({
    readEnv: () => "",
    readPositiveInt: (_name, fallback) => fallback
  });

  assert.equal(timing.intervalMs, 60 * 60 * 1000);
  assert.equal(timing.intervalMs, DEFAULT_INTERVAL_MS);
  assert.equal(timing.busyRetryMs, DEFAULT_RETRY_MS);
  assert.equal(timing.failureRetryMs, DEFAULT_RETRY_MS);
  assert.equal(timing.runOnStart, true);
});

test("wiki lint worker honors explicit timing env values", () => {
  const values = new Map([
    ["WIKI_LINT_WORKER_RUN_ON_START", "0"],
    ["WIKI_LINT_WORKER_INTERVAL_MS", "3600000"],
    ["WIKI_LINT_WORKER_START_DELAY_MS", "3000"],
    ["WIKI_LINT_WORKER_BUSY_RETRY_MS", "45000"],
    ["WIKI_LINT_WORKER_FAILURE_RETRY_MS", "90000"]
  ]);

  const timing = normalizeWikiLintWorkerTiming({
    readEnv: (name) => values.get(name) || "",
    readPositiveInt: (name, fallback) => {
      const value = Number(values.get(name));
      return Number.isFinite(value) && value > 0 ? value : fallback;
    }
  });

  assert.deepEqual(timing, {
    intervalMs: 3600000,
    startDelayMs: 3000,
    busyRetryMs: 45000,
    failureRetryMs: 90000,
    runOnStart: false
  });
});

test("wiki lint worker interval is only scheduled after a completed or disabled run", () => {
  assert.equal(shouldScheduleIntervalAfterRun({ completed: true }), true);
  assert.equal(shouldScheduleIntervalAfterRun({ disabled: true }), true);
  assert.equal(shouldScheduleIntervalAfterRun({ busy: true }), false);
  assert.equal(shouldScheduleIntervalAfterRun({ failed: true }), false);
  assert.equal(shouldScheduleIntervalAfterRun(null), false);
});

test("wiki lint worker retries interrupted state writes instead of consuming interval", () => {
  assert.equal(
    shouldRetryAfterRunFailure(new Error("State changed during wiki lint; skip this worker write and retry next cycle.")),
    true
  );
  assert.equal(shouldRetryAfterRunFailure(new Error("state-changed-during-lint")), true);
});
