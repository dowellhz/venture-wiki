const assert = require("node:assert/strict");
const test = require("node:test");

const { createIngestPipelineStep, runIngestPipeline } = require("../ingest/ingest-pipeline-runner.js");

test("ingest pipeline runner executes ordered steps and carries the latest result", async () => {
  const calls = [];
  const result = await runIngestPipeline([
    createIngestPipelineStep("prepare", async () => {
      calls.push("prepare");
      return { ok: true, value: 1 };
    }),
    createIngestPipelineStep("publish", async (state) => {
      calls.push(`${state.currentStep}:${state.result.value}`);
      return { ok: true, value: state.result.value + 1 };
    })
  ]);

  assert.deepEqual(calls, ["prepare", "publish:1"]);
  assert.deepEqual(result, { ok: true, value: 2 });
});

test("ingest pipeline runner skips optional steps", async () => {
  const calls = [];
  const result = await runIngestPipeline([
    createIngestPipelineStep("skip-me", async () => calls.push("skip-me"), { skip: true }),
    createIngestPipelineStep("run-me", async () => {
      calls.push("run-me");
      return { ok: true };
    })
  ]);

  assert.deepEqual(calls, ["run-me"]);
  assert.deepEqual(result, { ok: true });
});
