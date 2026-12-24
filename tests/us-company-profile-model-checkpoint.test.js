"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { testEnv } = require("./helpers/env.js");
const { createModelAnalysisService } = require("../us-company/profile-ai-service.js");

test("US profile confirms the raw model result before budget success and restores it after restart", async () => {
  const previousFetch = global.fetch;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const events = [];
  let saved = {};
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    events.push("fetch");
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      type: "company", summary: "模型摘要", companyIntro: "模型公司介绍", sections: { CEO: "Alice" }, confidence: "0.9"
    }) } }], usage: { total_tokens: 9 } }) };
  };
  const createService = () => createModelAnalysisService({
    readRuntimeEnv: (name) => testEnv[name],
    fetchImpl: (...args) => global.fetch(...args),
    getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "model", apiKey: "key" }),
    appendAuditEvent: async () => {},
    buildSystemPrompt: () => "system prompt",
    buildModelInput: async () => "模型输入",
    analyzeLocally: () => ({ summary: "本地摘要" }),
    normalizeResult: (result) => result,
    normalizeType: (type) => type === "company" ? "公司" : type,
    isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear() {} })
  });
  const context = (restored = false) => ({
    radarBusinessTaskId: "us-profile-task",
    modelCallOutputTokenLimit: 256,
    modelCallBudget: restored ? {
      reserve: async () => assert.fail("restored profile must not reserve"),
      settle: async () => assert.fail("restored profile must not settle")
    } : {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    },
    checkpointData: structuredClone(saved),
    checkpoint: async patch => {
      events.push("checkpoint");
      saved = { ...saved, ...structuredClone(patch) };
      return { ok: true };
    }
  });
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "0";
  try {
    const first = await createService().analyzeMaterial({ title: "Acme", text: "公司资料" }, context());
    assert.equal(first.summary, "模型摘要");
    assert.deepEqual(events.slice(0, 4), ["reserve", "fetch", "checkpoint", "settle:succeeded"]);
    const restored = await createService().analyzeMaterial({ title: "Acme", text: "公司资料" }, context(true));
    assert.equal(restored.summary, "模型摘要");
    assert.equal(calls, 1);
  } finally {
    global.fetch = previousFetch;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
  }
});
