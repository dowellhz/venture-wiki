"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");

class AddStep extends PipelineStep {
  constructor(name, value) {
    super(name);
    this.value = value;
  }

  async process(context) {
    return { ...context, values: [...(context.values || []), this.value] };
  }
}

test("Pipeline executes steps in order", async () => {
  const pipeline = new Pipeline([
    new AddStep("prepare-materials", "prepare"),
    new AddStep("public-enrichment", "enrich"),
    new AddStep("analyze-draft", "analyze")
  ]);

  assert.deepEqual(await pipeline.execute({ values: [] }), {
    values: ["prepare", "enrich", "analyze"],
    currentStep: "analyze-draft"
  });
});

test("Pipeline stops when a step marks the context complete", async () => {
  const pipeline = new Pipeline([
    new AddStep("first", "first"),
    {
      name: "stop",
      process: async (context) => ({ ...context, shouldStop: true })
    },
    new AddStep("never", "never")
  ]);

  const result = await pipeline.execute({ values: [] });

  assert.deepEqual(result.values, ["first"]);
  assert.equal(result.shouldStop, true);
});

test("Pipeline can capture step errors with failed step metadata", async () => {
  const pipeline = new Pipeline([
    {
      name: "explode",
      process: async () => {
        throw new Error("boom");
      }
    }
  ], { catchErrors: true });

  const result = await pipeline.execute({});

  assert.equal(result.shouldStop, true);
  assert.equal(result.failedStep, "explode");
  assert.equal(result.error, "boom");
});

test("PipelineStep requires a name and process implementation", async () => {
  const step = new PipelineStep("base");

  assert.equal(step.name, "base");
  await assert.rejects(() => step.process({}), /process must be implemented/);
  assert.throws(() => new PipelineStep().name, /must define a name/);
});
