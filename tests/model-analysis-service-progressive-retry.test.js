const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createModelAnalysisServiceBase,

} = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");

function createModelAnalysisService(options) {
  return createModelAnalysisServiceBase({ readRuntimeEnv: key => testEnv[key], ...options, createCompanyModelAnalysisCapabilities });
}
test("progressive company analysis does not stack request retry after a hung field group", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  const previousMaxAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  const previousRetryDelay = testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
  const previousGroupTimeout = testEnv.DEEPSEEK_FIELD_GROUP_TIMEOUT_MS;
  const previousGrace = testEnv.DEEPSEEK_MODEL_HARD_TIMEOUT_GRACE_MS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "2";
  testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = "0";
  testEnv.DEEPSEEK_FIELD_GROUP_TIMEOUT_MS = "1";
  testEnv.DEEPSEEK_MODEL_HARD_TIMEOUT_GRACE_MS = "1";
  const previousFetch = global.fetch;
  const requests = [];
  const auditEvents = [];
  const progressEvents = [];
  let overviewAttempts = 0;
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    if (system.includes("只抽取公司基本信息")) {
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({ basicInfo: { 公司名称: "测试公司" } }) } }] })
      };
    }
    if (user.includes("当前字段组：概览与定位")) {
      overviewAttempts += 1;
      return new Promise(() => {});
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: "{}" } }] })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload }),
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "测试公司提供企业知识库产品。",
      analyzeLocally: () => ({ title: "测试公司", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "测试公司.md",
      companyName: "测试公司",
      text: "测试公司提供企业知识库产品。"
    }, {
      reportProgress: (event) => progressEvents.push(event)
    });

    assert.equal(result.companyIntroData.basicInfo.公司名称, "测试公司");
    assert.equal(result.summary, "");
    assert.equal(result.generationState.status, "degraded");
    assert.equal(result.generationState.timeoutFailures, 1);
    assert.equal(overviewAttempts, 1);
    assert.equal(requests.filter((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段组：概览与定位");
    }).length, 1);
    assert.equal(auditEvents.some(({ event, type }) => (
      (event || type) === "model.deepseek.request_retry"
    )), false);
    assert.equal(auditEvents.some(({ event, type, payload, detail }) => (
      (event || type) === "model.deepseek.field_group_fallback_skipped"
      && (payload || detail)?.group === "概览与定位"
    )), true);
    assert.equal(progressEvents.some((event) => event.status === "retrying"), false);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
    if (previousMaxAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousMaxAttempts;
    if (previousRetryDelay === undefined) delete testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
    else testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = previousRetryDelay;
    if (previousGroupTimeout === undefined) delete testEnv.DEEPSEEK_FIELD_GROUP_TIMEOUT_MS;
    else testEnv.DEEPSEEK_FIELD_GROUP_TIMEOUT_MS = previousGroupTimeout;
    if (previousGrace === undefined) delete testEnv.DEEPSEEK_MODEL_HARD_TIMEOUT_GRACE_MS;
    else testEnv.DEEPSEEK_MODEL_HARD_TIMEOUT_GRACE_MS = previousGrace;
  }
});

test("progressive company analysis records group and field fallback audits", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  const previousMaxAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  const previousRetryDelay = testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "1";
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = "0";
  const previousFetch = global.fetch;
  const auditEvents = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    if (system.includes("只抽取公司基本信息")) {
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({ basicInfo: { 公司名称: "测试公司" } }) } }] })
      };
    }
    return {
      ok: false,
      status: 500,
      json: async () => ({})
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "测试公司提供企业知识库产品。",
      analyzeLocally: () => ({ title: "测试公司", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "测试公司.md",
      companyName: "测试公司",
      text: "测试公司提供企业知识库产品。"
    });

    assert.equal(result.companyIntroData.basicInfo.公司名称, "测试公司");
    assert.equal(auditEvents.some((event) => event.type === "model.deepseek.field_group_fallback"), true);
    assert.equal(auditEvents.some((event) => event.type === "model.deepseek.field_fallback"), true);
    assert.equal(auditEvents.some((event) => /audit is not defined/.test(event.detail?.reason || "")), false);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
    if (previousMaxAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousMaxAttempts;
    if (previousRetryDelay === undefined) delete testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
    else testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = previousRetryDelay;
  }
});
