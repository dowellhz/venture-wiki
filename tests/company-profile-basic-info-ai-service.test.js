"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildBasicInfoMessages,
  createCompanyProfileBasicInfoAiService,
  normalizeBasicInfo
} = require("../company/ai/company-profile-basic-info-ai-service.js");
const { parseJsonObject } = require("../ai/model-json-response.js");

function createService(overrides = {}) {
  return createCompanyProfileBasicInfoAiService({
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    modelRequestUrl: () => "https://model.example/chat/completions",
    parseJsonObject,
    readRuntimeEnv: (key) => ({
      DEEPSEEK_FIELD_TIMEOUT_MS: "50",
      DEEPSEEK_MODEL_MAX_ATTEMPTS: "1",
      DEEPSEEK_MODEL_RETRY_DELAY_MS: "0"
    })[key] || "",
    recordUsage: async () => {},
    ...overrides
  });
}

function request(service, context = {}) {
  return service.callCompanyBasicInfoModel({
    title: "Acme",
    material: { title: "memo.pdf" },
    context,
    config: { provider: "deepseek", model: "model-x" },
    apiKey: "key",
    modelInput: "Acme 是一家企业服务公司。",
    sourcePriorityText: "上传资料优先",
    buildSystemPrompt: () => "system"
  });
}

test("company basic info model builds scoped messages and normalizes fields", async () => {
  let sentBody = null;
  const usage = [];
  const service = createService({
    fetchImpl: async (_url, options) => {
      sentBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"basicInfo":{"公司名称":"Acme","CEO":"","所属行业":"企业服务"}}' } }],
          usage: { total_tokens: 9 }
        })
      };
    },
    recordUsage: async (_audit, event) => usage.push(event)
  });

  assert.deepEqual(await request(service), { 公司名称: "Acme", 所属行业: "企业服务" });
  assert.equal(sentBody.model, "model-x");
  assert.match(sentBody.messages[0].content, /只抽取公司基本信息/);
  assert.equal(usage[0].operation, "basic_info");
});

test("company basic info model returns empty object for empty choices", async () => {
  const service = createService({ fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [] }) }) });
  assert.deepEqual(await request(service), {});
});

test("company basic info model rejects HTTP and malformed JSON responses", async () => {
  const httpService = createService({ fetchImpl: async () => ({ ok: false, status: 503 }) });
  await assert.rejects(request(httpService, {
    signal: { aborted: true, throwIfAborted: () => {} }
  }), /DeepSeek basicInfo HTTP 503/);

  const malformedService = createService({
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"broken":}' } }] }) })
  });
  await assert.rejects(request(malformedService), SyntaxError);
});

test("company basic info model stops before network when caller is aborted", async () => {
  let fetched = false;
  const service = createService({ fetchImpl: async () => { fetched = true; return { ok: true }; } });
  await assert.rejects(request(service, {
    signal: { throwIfAborted: () => { throw new Error("aborted"); } }
  }), /aborted/);
  assert.equal(fetched, false);
});

test("company basic info helpers reject arrays and empty field values", () => {
  assert.deepEqual(normalizeBasicInfo({ basicInfo: [] }), {});
  assert.deepEqual(normalizeBasicInfo({ basicInfo: { CEO: "  ", 官网: "https://acme.test" } }), { 官网: "https://acme.test" });
  assert.deepEqual(normalizeBasicInfo({ basicInfo: { 公司阶段: "临床阶段" } }), {});
  assert.deepEqual(normalizeBasicInfo({ basicInfo: { 公司阶段: "Series B" } }), { 公司阶段: "B轮" });
  const messages = buildBasicInfoMessages({
    title: "Acme", material: { title: "memo" }, modelInput: "body",
    sourcePriorityText: "upload", buildSystemPrompt: () => "system"
  });
  assert.match(messages[1].content, /指定公司名称：Acme/);
  assert.match(messages[0].content, /临床阶段.*禁止写入公司阶段/);
});

test("basic info restores its parsed response before repeating the model request", async () => {
  let saved, calls = 0;
  const service = createService({ fetchImpl: async () => { calls++; return { ok: true, json: async () => ({
    choices: [{ message: { content: '{"basicInfo":{"公司名称":"Acme"}}' } }]
  }) }; } });
  const context = () => ({ jobId: "job", checkpointData: structuredClone(saved), checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  assert.deepEqual(await request(service, context()), { 公司名称: "Acme" });
  assert.deepEqual(await request(service, context()), { 公司名称: "Acme" });
  assert.equal(calls, 1);
});
