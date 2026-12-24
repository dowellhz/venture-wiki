"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createModelTextGenerationService } = require("../ai/model-text-generation-service.js");

test("text model generation requests plain text and records usage", async () => {
  let requestBody = null;
  let usageCall = null;
  const service = createModelTextGenerationService({
    getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "reasoner", apiKey: "secret" }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    appendAuditEvent: async () => {},
    recordUsage: async (...args) => { usageCall = args; },
    readRuntimeEnv: () => "",
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "# 招股书解读\n正文" } }],
          usage: { prompt_tokens: 100, completion_tokens: 20 }
        })
      };
    }
  });

  const result = await service.generateText({
    operation: "prospectus_report_synthesis",
    prompt: "请成稿",
    maxTokens: 12000,
    maxAttempts: 1
  });

  assert.equal(service.isEnabled(), true);
  assert.equal(result.ok, true);
  assert.equal(result.text, "# 招股书解读\n正文");
  assert.equal(requestBody.max_tokens, 12000);
  assert.equal(Object.hasOwn(requestBody, "response_format"), false);
  assert.equal(requestBody.messages[0].content, "请成稿");
  assert.equal(usageCall[1].operation, "prospectus_report_synthesis");
});

test("text model generation fails closed on an empty response", async () => {
  const service = createModelTextGenerationService({
    getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "reasoner", requiresApiKey: false }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    appendAuditEvent: async () => {},
    recordUsage: async () => {},
    readRuntimeEnv: () => "",
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "" } }] }) })
  });

  const result = await service.generateText({ prompt: "请成稿", maxAttempts: 1 });

  assert.equal(result.ok, false);
  assert.match(result.error, /未返回有效文本/);
});

test("text model generation restores a confirmed persistent job response", async () => {
  let fetches = 0;
  const checkpointData = {};
  const context = {
    jobId: "paper-job-1",
    checkpointData,
    checkpoint: async (patch) => {
      Object.assign(checkpointData, structuredClone(patch));
      return { ok: true };
    }
  };
  const createService = (apiKey) => createModelTextGenerationService({
    getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "reasoner", apiKey }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    appendAuditEvent: async () => {},
    recordUsage: async () => {},
    readRuntimeEnv: () => "",
    fetchImpl: async () => {
      fetches += 1;
      return { ok: true, json: async () => ({ choices: [{ message: { content: "持久化报告正文" } }] }) };
    }
  });
  const request = { operation: "industry_paper_finalization", prompt: "相同输入", maxAttempts: 1 };

  assert.equal((await createService("first-key").generateText(request, context)).checkpointReused, false);
  const restored = await createService("rotated-key").generateText(request, context);
  assert.equal(restored.text, "持久化报告正文");
  assert.equal(restored.checkpointReused, true);
  assert.equal(fetches, 1);
  assert.equal(Object.keys(checkpointData).filter(key => key.startsWith("markdownModel_")).length, 1);
});
