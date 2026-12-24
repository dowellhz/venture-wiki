"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { testEnv } = require("./helpers/env.js");
const {
  createStructuredJsonModelService,
  resolveModelRequestUrl
} = require("../ai/structured-json-model-service.js");

test("structured JSON model requests native JSON mode and parses one object", async () => {
  let requestBody = null;
  let usageCall = null;
  const service = createStructuredJsonModelService({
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
          choices: [{ message: { content: "```json\n{\"status\":\"ok\"}\n```" } }],
          usage: { prompt_tokens: 10, completion_tokens: 3 }
        })
      };
    }
  });

  const result = await service.generateJson({
    label: "测试结构化输出",
    operation: "test_structured_json",
    prompt: "只输出 JSON",
    maxTokens: 321
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { status: "ok" });
  assert.deepEqual(requestBody.response_format, { type: "json_object" });
  assert.equal(requestBody.max_tokens, 321);
  assert.equal(requestBody.messages[0].content, "只输出 JSON");
  assert.equal(usageCall[1].operation, "test_structured_json");
});

test("structured JSON model disables DeepSeek thinking so reasoning cannot consume the JSON budget", async () => {
  let requestBody = null;
  const service = createStructuredJsonModelService({
    getModelConfig: () => ({
      providerId: "deepseek",
      baseUrl: "https://api.deepseek.com/chat/completions",
      model: "deepseek-v4-flash",
      apiKey: "secret"
    }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    appendAuditEvent: async () => {},
    recordUsage: async () => {},
    readRuntimeEnv: () => "",
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: "stop", message: { content: "{\"status\":\"ok\"}" } }],
          usage: {}
        })
      };
    }
  });

  const result = await service.generateJson({ prompt: "只输出 JSON" });

  assert.equal(result.ok, true);
  assert.deepEqual(requestBody.thinking, { type: "disabled" });

  const thinkingResult = await service.generateJson({ prompt: "只输出 JSON", thinking: "enabled" });
  assert.equal(thinkingResult.ok, true);
  assert.deepEqual(requestBody.thinking, { type: "enabled" });
});

test("structured JSON model validates dependencies and supports runtime key fallback", async () => {
  const noConfig = await createStructuredJsonModelService({
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  }).generateJson({ prompt: "JSON" });
  assert.equal(noConfig.ok, false);
  assert.match(noConfig.error, /配置不可用/);

  const noTimeout = await createStructuredJsonModelService({
    getModelConfig: () => ({ requiresApiKey: false })
  }).generateJson({ prompt: "JSON" });
  assert.equal(noTimeout.ok, false);
  assert.match(noTimeout.error, /超时控制不可用/);

  const noKey = await createStructuredJsonModelService({
    getModelConfig: () => ({ model: "reasoner" }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    readRuntimeEnv: () => ""
  }).generateJson({ prompt: "JSON" });
  assert.equal(noKey.ok, false);
  assert.match(noKey.error, /API Key 未配置/);

  let requestBody = null;
  const withRuntimeKey = createStructuredJsonModelService({
    getModelConfig: () => ({ baseUrl: "not-a-url", model: "reasoner" }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    readRuntimeEnv: (name) => name === "DEEPSEEK_API_KEY" ? "runtime-key" : "",
    modelRequestUrl: () => "https://model.example/v1/chat/completions",
    recordUsage: async () => {},
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "{\"ok\":true}" } }] })
      };
    }
  });
  const result = await withRuntimeKey.generateJson({ prompt: "JSON" });

  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(requestBody, "thinking"), false);
});

test("structured JSON model fails closed when the provider returns reasoning without JSON content", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  try {
    const service = createStructuredJsonModelService({
      getModelConfig: () => ({
        providerId: "deepseek",
        baseUrl: "https://api.deepseek.com/chat/completions",
        model: "deepseek-v4-flash",
        requiresApiKey: false
      }),
      signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
      appendAuditEvent: async () => {},
      recordUsage: async () => {},
      readRuntimeEnv: () => "",
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            finish_reason: "length",
            message: { content: "", reasoning_content: "reasoning exhausted the output budget" }
          }],
          usage: {}
        })
      })
    });

    const result = await service.generateJson({ label: "行业研究审计", prompt: "JSON" });

    assert.equal(result.ok, false);
    assert.match(result.error, /未返回合法 JSON/);
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
  }
});

test("structured JSON model fails closed on malformed content", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  try {
    const service = createStructuredJsonModelService({
      getModelConfig: () => ({ baseUrl: "https://model.example/v1/chat/completions", model: "reasoner", requiresApiKey: false }),
      signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
      appendAuditEvent: async () => {},
      recordUsage: async () => {},
      readRuntimeEnv: () => "",
      fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "这不是 JSON" } }] }) })
    });

    const result = await service.generateJson({ prompt: "JSON" });

    assert.equal(result.ok, false);
    assert.match(result.error, /合法 JSON/);
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
  }
});

test("structured JSON model retries malformed JSON and accepts the next valid response", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  const previousDelay = testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "2";
  testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = "0";
  let attempts = 0;
  const audits = [];
  try {
    const service = createStructuredJsonModelService({
      getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "reasoner", requiresApiKey: false }),
      signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      recordUsage: async () => {},
      readRuntimeEnv: () => "",
      fetchImpl: async () => {
        attempts += 1;
        const content = attempts === 1 ? '{"findings":[{"code":"cut_off"}' : '{"ok":true,"findings":[]}';
        return { ok: true, json: async () => ({ choices: [{ message: { content } }], usage: {} }) };
      }
    });

    const result = await service.generateJson({
      label: "事实审计",
      operation: "prospectus_fact_audit",
      prompt: "JSON"
    });

    assert.equal(result.ok, true);
    assert.deepEqual(result.value, { ok: true, findings: [] });
    assert.equal(attempts, 2);
    assert.equal(audits.some((event) => event.type === "model.deepseek.request_retry"), true);
    const issue = audits.find((event) => event.type === "model.structured_json.issue");
    assert.equal(issue.detail.issueType, "malformed_json");
    assert.equal(issue.detail.responseChars > 0, true);
    assert.equal(issue.detail.responseHash.length, 64);
    assert.equal(issue.detail.responsePreview, "{\"findings\":[{\"code\":\"cut_off\"}");
    assert.equal(audits.some((event) => event.type === "model.structured_json.recovered"), true);
    assert.equal(audits.some((event) => event.type === "model.structured_json.exhausted"), false);
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
    if (previousDelay === undefined) delete testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
    else testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = previousDelay;
  }
});

test("structured JSON model records an exhausted parse issue without full response content", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  const audits = [];
  try {
    const service = createStructuredJsonModelService({
      getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "reasoner", requiresApiKey: false }),
      signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      recordUsage: async () => {},
      readRuntimeEnv: () => "",
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ choices: [{ message: { content: `{"detail":"${"敏感正文".repeat(200)}"` } }] })
      })
    });

    const result = await service.generateJson({
      operation: "prospectus_fact_audit",
      prompt: "JSON",
      auditMeta: { companyName: "示例公司", auditLane: "technology_governance" }
    }, { jobId: "job_ledger_1" });

    assert.equal(result.ok, false);
    const exhausted = audits.find((event) => event.type === "model.structured_json.exhausted");
    assert.equal(exhausted.detail.jobId, "job_ledger_1");
    assert.equal(exhausted.detail.companyName, "示例公司");
    assert.equal(exhausted.detail.auditLane, "technology_governance");
    assert.equal(exhausted.detail.responsePreview.length <= 360, true);
    assert.equal(exhausted.detail.responseHash.length, 64);
    assert.equal(Object.hasOwn(exhausted.detail, "response"), false);
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
  }
});

test("structured JSON model resolves OpenAI-compatible endpoints once", () => {
  assert.equal(resolveModelRequestUrl({ baseUrl: "https://model.example/v1/" }), "https://model.example/v1/chat/completions");
  assert.equal(resolveModelRequestUrl({ baseUrl: "https://model.example/v1/chat/completions" }), "https://model.example/v1/chat/completions");
});
