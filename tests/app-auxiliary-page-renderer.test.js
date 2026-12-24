const test = require("node:test");
const assert = require("node:assert/strict");

const auxiliaryRendererApi = require("../frontend/app-auxiliary-page-renderer.js");

test("app auxiliary page renderer renders qa state", () => {
  const calls = [];
  const renderer = auxiliaryRendererApi.create({
    query: () => null,
    qaViewModel: {
      getRenderState: () => ({
        qaResult: { engine: "deepseek" },
        qaMessages: [{ role: "assistant", content: "答案" }]
      })
    },
    formatRichText: (value) => String(value || ""),
    escapeHtml: (value) => String(value || ""),
    qaView: {
      renderQaView: (input) => calls.push(input)
    }
  });

  renderer.renderQa();

  assert.deepEqual(calls[0].qaResult, { engine: "deepseek" });
  assert.deepEqual(calls[0].qaMessages, [{ role: "assistant", content: "答案" }]);
});

test("app auxiliary page renderer renders pipeline state", () => {
  const calls = [];
  const renderer = auxiliaryRendererApi.create({
    query: () => null,
    getState: () => ({ pipeline: [{ id: "p1" }] }),
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    qaViewModel: { getRenderState: () => ({}) },
    pipelineView: {
      renderPipelineView: (input) => calls.push(input)
    }
  });

  renderer.renderPipeline();

  assert.deepEqual(calls[0].pipeline, [{ id: "p1" }]);
});
