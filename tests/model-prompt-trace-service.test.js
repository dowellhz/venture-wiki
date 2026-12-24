"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { testEnv } = require("./helpers/env.js");
const {
  modelPromptTraceEnabled,
  traceModelPrompt,
  traceModelResponse,
  truncatePromptTrace
} = require("../ai/model-prompt-trace-service.js");

const TRACE_KEYS = ["MODEL_PROMPT_TRACE_ENABLED", "MODEL_PROMPT_TRACE_MAX_CHARS"];

function withTraceEnv(values, run) {
  const previous = Object.fromEntries(TRACE_KEYS.map((key) => [key, testEnv[key]]));
  Object.assign(testEnv, values);
  return Promise.resolve(run()).finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete testEnv[key];
      else testEnv[key] = value;
    }
  });
}

test("model prompt trace stays disabled without explicit runtime toggle", async () => {
  await withTraceEnv({ MODEL_PROMPT_TRACE_ENABLED: "0" }, async () => {
    let calls = 0;
    await traceModelPrompt(() => { calls += 1; });
    await traceModelResponse(() => { calls += 1; });
    assert.equal(modelPromptTraceEnabled(), false);
    assert.equal(calls, 0);
  });
});

test("model prompt trace records normalized request and response payloads", async () => {
  await withTraceEnv({ MODEL_PROMPT_TRACE_ENABLED: "1", MODEL_PROMPT_TRACE_MAX_CHARS: "1000" }, async () => {
    const events = [];
    const appendAuditEvent = async (...args) => events.push(args);
    await traceModelPrompt(appendAuditEvent, {
      operation: "profile",
      label: "公司档案",
      meta: { candidateId: "candidate-1" },
      messages: [{ role: "user", content: "分析公司" }, { content: null }]
    });
    await traceModelResponse(appendAuditEvent, {
      operation: "profile",
      payload: { choices: [{ message: { content: "分析结果" } }], usage: { total_tokens: 12 } }
    });
    assert.equal(events.length, 2);
    assert.equal(events[0][0], "model.prompt_trace.request");
    assert.deepEqual(events[0][1].messages, [
      { role: "user", content: "分析公司" },
      { role: "", content: "" }
    ]);
    assert.equal(events[1][0], "model.prompt_trace.response");
    assert.equal(events[1][1].content, "分析结果");
    assert.deepEqual(events[1][1].usage, { total_tokens: 12 });
  });
});

test("model prompt trace handles missing callbacks and truncates oversized content", async () => {
  await withTraceEnv({ MODEL_PROMPT_TRACE_ENABLED: "1", MODEL_PROMPT_TRACE_MAX_CHARS: "invalid" }, async () => {
    await traceModelPrompt(null, { messages: [] });
    await traceModelResponse(undefined, { payload: null });
    assert.equal(truncatePromptTrace("short"), "short");
    const longText = "x".repeat(13000);
    const truncated = truncatePromptTrace(longText);
    assert.match(truncated, /^x{12000}\n\.\.\.\[truncated 1000 chars\]$/);
  });
});
