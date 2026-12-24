const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { createPaperWorkflowContext } = require("../industry-paper/paper-workflow-context.js");
const { runPaperWorkflowPipeline } = require("../industry-paper/paper-workflow-pipeline.js");

test("paper workflow pipeline executes explicit steps in order", async () => {
  const calls = [];
  const actions = Object.fromEntries([
    ["submit", "paper-submit"],
    ["fetch", "paper-fetch"],
    ["parse", "paper-parse"],
    ["metadata", "paper-metadata"],
    ["analysis", "paper-analysis"],
    ["finalization", "paper-finalization"],
    ["quality", "paper-quality"],
    ["persist", "paper-persist"]
  ].map(([action, step]) => [action, async (context) => {
    calls.push(step);
    return context;
  }]));
  actions.publish = async (context) => {
    calls.push("paper-publish");
    return { ...context, shouldStop: true, finalResult: Result.ok({ status: "published", paperId: "paper_1" }) };
  };

  const result = await runPaperWorkflowPipeline(createPaperWorkflowContext({ actions }), {
    now: () => "2026-07-11T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    "paper-submit",
    "paper-fetch",
    "paper-parse",
    "paper-metadata",
    "paper-analysis",
    "paper-finalization",
    "paper-persist",
    "paper-quality",
    "paper-publish"
  ]);
});

test("paper workflow pipeline exposes failed step metadata", async () => {
  const result = await runPaperWorkflowPipeline(createPaperWorkflowContext({
    actions: {
      submit: async (context) => ({ ...context, paper: { id: "paper_1" } }),
      fetch: async () => {
        throw new Error("download failed");
      },
      fail: async () => {}
    }
  }), {
    now: () => "2026-07-11T00:00:00.000Z"
  });

  assert.equal(result.ok, false);
  assert.equal(result.failedStep, "paper-fetch");
  assert.equal(result.error, "download failed");
});
