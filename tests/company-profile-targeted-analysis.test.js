"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyMaterialAnalysisService
} = require("../company/ai/company-material-analysis-service.js");
const {
  buildCompanyFieldGroups,
  progressiveCompanyFields
} = require("../company/ai/company-profile-prompt-service.js");
const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("../shared-company/company-profile-section-contract.js");

test("progressive company fields cover every core profile section", () => {
  const fieldNames = new Set(progressiveCompanyFields().map((field) => field.name));
  assert.deepEqual(
    COMPANY_PROFILE_CORE_SECTIONS.filter((section) => !fieldNames.has(section)),
    []
  );
  const targeted = progressiveCompanyFields({
    targetSections: ["sections.产品与服务"]
  });
  assert.deepEqual(targeted.map((field) => field.name), ["产品与服务"]);
  assert.deepEqual(
    buildCompanyFieldGroups(targeted).map((group) => ({
      name: group.name,
      fields: group.fields.map((field) => field.name)
    })),
    [{ name: "团队与业务", fields: ["产品与服务"] }]
  );
  const moatAndCompetition = progressiveCompanyFields({
    targetSections: ["技术与产品壁垒", "sections.竞争格局与差异化"]
  });
  assert.deepEqual(
    buildCompanyFieldGroups(moatAndCompetition).map((group) => ({
      name: group.name,
      fields: group.fields.map((field) => field.name)
    })),
    [{ name: "壁垒与竞争", fields: ["技术与产品壁垒", "竞争格局与差异化"] }]
  );
});

test("targeted company analysis calls only the requested field group", async () => {
  const previousFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    return {
      ok: true,
      json: async () => ({
        usage: { input_tokens: 20, output_tokens: 10 },
        choices: [{
          message: {
            content: JSON.stringify({
              产品与服务: {
                text: "公司提供 Kimi 助手、开放平台 API 与企业级模型服务。"
              }
            })
          }
        }]
      })
    };
  };

  try {
    const fallback = {
      title: "月之暗面",
      type: "公司",
      summary: "现有摘要",
      sections: { 公司定位: "现有定位" },
      formattedSections: {},
      confidence: "0.5",
      engine: "local"
    };
    const service = createTestAnalysisService(fallback);
    const result = await service.analyzeMaterial({
      title: "月之暗面定点资料",
      companyName: "月之暗面",
      text: "月之暗面提供 Kimi 助手、开放平台 API 与企业级模型服务。"
    }, {
      restrictAnalysisToTargetFields: true,
      analysisTargetSections: ["产品与服务"]
    });

    assert.equal(
      result.sections.产品与服务,
      "公司提供 Kimi 助手、开放平台 API 与企业级模型服务。"
    );
    assert.equal(result.sections.公司定位, "现有定位");
    assert.equal(requests.length, 1);
    const userPrompt = requests[0].messages.find((message) => message.role === "user")?.content || "";
    assert.match(userPrompt, /当前字段组：团队与业务/);
    assert.match(userPrompt, /产品与服务/);
    assert.doesNotMatch(userPrompt, /当前字段组：概览与定位/);
    assert.equal(requests[0].messages.some((message) => (
      /只抽取公司基本信息/.test(message.content)
    )), false);
  } finally {
    global.fetch = previousFetch;
  }
});

test("targeted company analysis keeps fallback instead of generating a whole profile", async () => {
  const previousFetch = global.fetch;
  const requests = [];
  const audits = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              产品与服务: { text: "" }
            })
          }
        }]
      })
    };
  };

  try {
    const fallback = {
      title: "测试公司",
      type: "公司",
      summary: "保留摘要",
      sections: { 产品与服务: "" },
      formattedSections: {},
      confidence: "0.5",
      engine: "local"
    };
    const service = createTestAnalysisService(fallback, {
      appendAuditEvent: async (type, detail) => audits.push({ type, detail })
    });
    const result = await service.analyzeMaterial({
      title: "测试公司定点资料",
      companyName: "测试公司",
      text: "当前来源没有可确认的产品信息。"
    }, {
      restrictAnalysisToTargetFields: true,
      analysisTargetSections: ["产品与服务"]
    });

    assert.deepEqual(result, {
      ...fallback,
      generationState: {
        status: "incomplete",
        timeoutFailures: 0,
        consecutiveTimeouts: 0,
        maxConsecutiveTimeouts: 3,
        open: false,
        opened: false,
        budgetExceeded: false,
        semanticFallback: true,
        retryable: true,
        reason: "targeted_model_request_failed"
      }
    });
    assert.equal(requests.length, 1);
    assert.equal(requests.some((request) => request.messages.some((message) => (
      /整理要求：严格按系统规则抽取/.test(message.content)
    ))), false);
    assert(audits.some((event) => event.type === "model.deepseek.targeted_fallback"));
  } finally {
    global.fetch = previousFetch;
  }
});

test("company analysis reuses normalized input for an exact repeated pass", async () => {
  let translations = 0;
  let fieldGroups = 0;
  const audits = [];
  const fallback = {
    title: "Acme",
    type: "公司",
    summary: "existing summary",
    sections: { 产品与服务: "existing product" },
    formattedSections: {}
  };
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    if (/资料翻译器/.test(system)) {
      translations += 1;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ sourceLanguage: "english", translatedText: "公司为全球客户提供企业软件。".repeat(20) }) } }]
        })
      };
    }
    fieldGroups += 1;
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ 产品与服务: { text: "公司提供企业软件。" } }) } }]
      })
    };
  };
  const service = createTestAnalysisService(fallback, {
    fetchImpl,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const context = {
    restrictAnalysisToTargetFields: true,
    analysisTargetSections: ["产品与服务"],
    companyAnalysisCache: {}
  };
  const material = {
    title: "Acme material",
    companyName: "Acme",
    text: "company develops enterprise software for global customers. ".repeat(30)
  };

  await service.analyzeMaterial(material, context);
  await service.analyzeMaterial(material, context);

  assert.equal(translations, 1);
  assert.equal(fieldGroups, 2);
  assert.equal(audits.some((event) => event.type === "model.source_translation.reused"), true);
});

function createTestAnalysisService(fallback, overrides = {}) {
  return createCompanyMaterialAnalysisService({
    getModelConfig: () => ({
      apiKey: "test-key",
      model: "test-model",
      baseUrl: "https://api.example.com"
    }),
    appendAuditEvent: async () => {},
    buildSystemPrompt: () => "system",
    buildModelInput: async (material) => material.text,
    analyzeLocally: () => JSON.parse(JSON.stringify(fallback)),
    normalizeResult: (value) => value,
    normalizeType: (value) => value,
    isAbortError: (error) => error?.name === "AbortError",
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    modelRequestUrl: () => "https://api.example.com/chat/completions",
    parseJsonObject: (value) => JSON.parse(value),
    getRuntimeValue: (key) => ({
      DEEPSEEK_PROGRESSIVE_FIELDS: "0",
      DEEPSEEK_PROGRESSIVE_GROUPS: "1"
    })[key] || "",
    ...overrides
  });
}
