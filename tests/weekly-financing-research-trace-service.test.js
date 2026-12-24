"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWeeklyFinancingResearchTraceService
} = require("../weekly-financing/weekly-financing-research-trace-service.js");

test("weekly financing research trace records ordered safe checkpoints", async () => {
  let stored = null;
  const storage = {
    readJson: async () => stored,
    writeJson: async (_path, value) => { stored = structuredClone(value); }
  };
  const values = ["2026-08-04T00:00:00.000Z", "2026-08-04T00:01:00.000Z"];
  const trace = createWeeklyFinancingResearchTraceService({
    storage,
    filePath: "/trace.json",
    runId: "run_1",
    now: () => values.shift()
  });

  await trace.record("research.started", { prompt: "secret prompt", eventCount: 38 });
  await trace.record("research.decided", { ok: true, status: "completed" });

  assert.equal(stored.runs.length, 1);
  assert.equal(stored.runs[0].completedAt, "2026-08-04T00:01:00.000Z");
  assert.deepEqual(stored.runs[0].stages.map((item) => item.stage), [
    "research.started",
    "research.decided"
  ]);
  assert.equal(stored.runs[0].stages[0].details.prompt, undefined);
  assert.equal(stored.runs[0].stages[0].details.eventCount, 38);
  assert.equal(stored.runs[0].stages[1].elapsedMsFromPrevious, 60000);
  assert.equal(stored.runs[0].stages[1].elapsedMsFromStart, 60000);
});
