"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createOpenDeepResearchRunRuntime } = require("../ai/open-deep-research/run-runtime.js");

test("ODR runtime accepts a final report that arrives during completion grace", async () => {
  let clock = 0;
  let stateReads = 0;
  const heartbeats = [];
  const runtime = createOpenDeepResearchRunRuntime({
    getJson: async (path) => {
      if (path.includes("/runs/")) return { status: clock >= 15 ? "success" : "running" };
      stateReads += 1;
      return clock >= 15
        ? { values: { final_report: "# 迟到但完整的研究报告\n\n事实与来源。" } }
        : { values: {} };
    },
    getTimeoutMs: () => 10,
    getCompletionGraceMs: () => 10,
    now: () => clock,
    sleepImpl: async () => { clock += 5; }
  });

  const result = await runtime.waitForBackgroundResearch({
    threadId: "thread_1",
    runId: "run_1",
    heartbeat: { update: (value) => heartbeats.push(value), beat: async () => {} }
  });

  assert.match(result.values.final_report, /迟到但完整/);
  assert.equal(stateReads, 1);
  assert.equal(heartbeats.some((value) => value.completionGrace === true), true);
});

test("ODR runtime still fails when report is absent after completion grace", async () => {
  let clock = 0;
  let stateReads = 0;
  const runtime = createOpenDeepResearchRunRuntime({
    getJson: async (path) => {
      if (path.includes("/runs/")) return { status: "running" };
      stateReads += 1;
      return { values: {} };
    },
    getTimeoutMs: () => 10,
    getCompletionGraceMs: () => 5,
    now: () => clock,
    sleepImpl: async () => { clock += 5; }
  });

  await assert.rejects(() => runtime.waitForBackgroundResearch({
    threadId: "thread_2",
    runId: "run_2"
  }), /尚未生成最终报告/);
  assert.equal(stateReads, 0);
});
