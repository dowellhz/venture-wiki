"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPersonDuplicateJudgeSchedulerRuntime
} = require("../person/services/person-duplicate-judge-scheduler-runtime.js");

test("person duplicate scheduler runs only when its persisted schedule is due", async () => {
  const calls = [];
  let lastRunAt = "";
  const runtime = createPersonDuplicateJudgeSchedulerRuntime({
    workerService: {
      runOnce: async (reason, config) => {
        calls.push({ reason, config });
        lastRunAt = "2026-10-05T00:00:00.000Z";
        return { ok: true, candidatePairs: 2 };
      }
    },
    readScheduleState: async () => ({ lastRunAt }),
    readConfig: async () => ({ enabled: true, intervalMs: 86_400_000 }),
    now: () => Date.parse("2026-10-05T00:00:00.000Z")
  });

  assert.equal((await runtime.runIfDue("startup")).candidatePairs, 2);
  assert.deepEqual(await runtime.runIfDue("interval"), {
    ok: true,
    skipped: true,
    reason: "not_due"
  });
  assert.equal(calls.length, 1);
});

test("person duplicate scheduler keeps the target capability disabled by config", async () => {
  let invoked = false;
  const runtime = createPersonDuplicateJudgeSchedulerRuntime({
    workerService: { runOnce: async () => { invoked = true; } },
    readScheduleState: async () => ({}),
    readConfig: async () => ({ enabled: false })
  });
  assert.equal((await runtime.runIfDue("interval")).reason, "disabled");
  assert.equal(invoked, false);
});

test("person duplicate scheduler close waits for the active run", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const runtime = createPersonDuplicateJudgeSchedulerRuntime({
    workerService: { runOnce: async () => pending },
    readScheduleState: async () => ({}),
    readConfig: async () => ({ enabled: true })
  });
  const run = runtime.runIfDue("interval");
  let closed = false;
  const close = runtime.close().then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);
  release({ ok: true });
  await Promise.all([run, close]);
  assert.equal(closed, true);
});
