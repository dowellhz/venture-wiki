"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { runPipelineSteps } = require("../report/industry-research-pipeline.js");

test("industry research pipeline merges explicit step results in order", async () => {
  const events = [];
  const state = await runPipelineSteps([
    {
      name: "plan",
      run: async () => Result.ok({ patch: { planning: { status: "generated" } } })
    },
    {
      name: "generate",
      run: async (current) => {
        assert.equal(current.planning.status, "generated");
        return Result.ok({ patch: { report: "# 摘要\n正文" } });
      }
    }
  ], { title: "测试" }, {
    title: "测试",
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  assert.equal(state.report, "# 摘要\n正文");
  assert.deepEqual(events.map((event) => event.detail.step), ["plan", "generate"]);
  assert.ok(events.every((event) => event.type === "industry.research.step_completed"));
});

test("industry research pipeline stops after a failed Result", async () => {
  let finalStepCalled = false;
  const events = [];

  await assert.rejects(
    runPipelineSteps([
      {
        name: "plan",
        run: async () => Result.ok({ patch: { planning: {} } })
      },
      {
        name: "source-audit",
        run: async () => Result.fail("audit unavailable")
      },
      {
        name: "publish",
        run: async () => {
          finalStepCalled = true;
          return Result.ok();
        }
      }
    ], {}, {
      title: "测试",
      appendAuditEvent: async (type, detail) => events.push({ type, detail })
    }),
    /audit unavailable/
  );

  assert.equal(finalStepCalled, false);
  assert.equal(events.at(-1).type, "industry.research.step_failed");
  assert.equal(events.at(-1).detail.step, "source-audit");
});

test("industry research pipeline restores completed stages before continuing", async () => {
  let planCalls = 0;
  let generateCalls = 0;
  const saved = [];
  const checkpointService = {
    restore(stage) {
      return stage === "plan" ? { patch: { planning: { status: "restored" } } } : null;
    },
    async save(stage, artifact) { saved.push({ stage, artifact }); },
    async saveFailure() {}
  };
  const state = await runPipelineSteps([
    {
      name: "plan",
      run: async () => { planCalls += 1; return Result.ok({ patch: { planning: {} } }); }
    },
    {
      name: "generate",
      run: async (current) => {
        generateCalls += 1;
        assert.equal(current.planning.status, "restored");
        return Result.ok({ patch: { report: "恢复后的报告" } });
      }
    }
  ], {}, { checkpointService });

  assert.equal(planCalls, 0);
  assert.equal(generateCalls, 1);
  assert.equal(state.report, "恢复后的报告");
  assert.deepEqual(saved.map((item) => item.stage), ["generate"]);
});
