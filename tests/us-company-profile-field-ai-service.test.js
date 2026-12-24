const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildFieldGroupMessages,
  buildFieldMessages,
  createProfileFieldAiService
} = require("../us-company/profile-field-ai-service.js");

function parseJsonObject(content = "") {
  const text = String(content || "").trim();
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

function createService({ fetchImpl, usage = [], translated = [] } = {}) {
  return createProfileFieldAiService({
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    modelRequestUrl: (config) => `${config.baseUrl}/chat/completions`,
    parseJsonObject,
    readRuntimeEnv: () => "",
    recordUsage: async (_appendAuditEvent, detail) => usage.push(detail),
    fetchImpl,
    languageService: {
      translateGeneratedCompanyTextIfNeeded: async ({ text, fieldName }) => {
        translated.push({ fieldName, text });
        return `中文：${text}`;
      }
    }
  });
}

test("US profile field AI service builds field prompt with financing and financial rules", () => {
  const financingMessages = buildFieldMessages({
    field: { name: "本轮融资", instruction: "融资详情" },
    title: "Acme AI",
    material: { title: "source" },
    fieldModelInput: "funding text",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });
  assert.match(financingMessages[0].content, /融资字段正文要可直接审核/);
  assert.match(financingMessages[0].content, /必须写 AI Agent/);
  assert.match(financingMessages[1].content, /当前字段：本轮融资/);

  const financialMessages = buildFieldMessages({
    field: { name: "财务与经营数据", instruction: "财务数据" },
    title: "Acme AI",
    material: { title: "source" },
    fieldModelInput: "financial text",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });
  assert.match(financialMessages[0].content, /财务字段正文要可直接审核/);
});

test("US profile financing group prompt uses the grouped response schema", () => {
  const messages = buildFieldGroupMessages({
    group: {
      name: "融资历史",
      fields: [{ name: "融资历史", instruction: "历史轮次" }]
    },
    title: "Acme AI",
    material: { title: "source" },
    groupModelInput: "Acme raised a Series A and Series C.",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });

  assert.match(messages[0].content, /\{"融资历史":\{"text":/);
  assert.match(messages[0].content, /必须写 AI Agent/);
});

test("US profile field AI service calls single field model and translates text", async () => {
  const usage = [];
  const translated = [];
  const requests = [];
  const service = createService({
    usage,
    translated,
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 12 },
          choices: [{ message: { content: JSON.stringify({ text: "Acme builds AI workflow software." }) } }]
        })
      };
    }
  });

  const result = await service.callCompanyFieldModel({
    field: { name: "公司定位", kind: "section", instruction: "业务定位" },
    title: "Acme AI",
    material: { title: "source", text: "Acme builds AI workflow software." },
    context: {},
    config: { baseUrl: "https://api.example.com", model: "deepseek-v4-pro" },
    apiKey: "test-key",
    modelInput: "Acme builds AI workflow software.",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });

  assert.equal(result.text, "中文：Acme builds AI workflow software.");
  assert.equal(requests[0].response_format.type, "json_object");
  assert.equal(usage[0].operation, "field");
  assert.deepEqual(translated[0], { fieldName: "公司定位", text: "Acme builds AI workflow software." });
});

test("US profile field AI service calls field group model and normalizes results", async () => {
  const usage = [];
  const requests = [];
  const group = {
    key: "business",
    name: "业务与产品",
    fields: [
      { name: "公司定位", instruction: "业务定位" },
      { name: "产品与服务", instruction: "产品服务" }
    ]
  };
  const service = createService({
    usage,
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 20 },
          choices: [{
            message: {
              content: JSON.stringify({
                公司定位: { text: "AI workflow company" },
                产品与服务: { text: "Workflow platform", formatted: { kind: "products" } }
              })
            }
          }]
        })
      };
    }
  });

  const result = await service.callCompanyFieldGroupModel({
    group,
    title: "Acme AI",
    material: { title: "source", text: "Acme builds workflow software." },
    context: {},
    config: { baseUrl: "https://api.example.com", model: "deepseek-v4-pro" },
    apiKey: "test-key",
    modelInput: "Acme builds workflow software.",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });

  assert.match(buildFieldGroupMessages({
    group,
    title: "Acme AI",
    material: { title: "source" },
    groupModelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  })[0].content, /顶层键必须是字段名/);
  assert.equal(requests[0].messages[1].content.includes("当前字段组：业务与产品"), true);
  assert.equal(result.公司定位.text, "中文：AI workflow company");
  assert.equal(result.产品与服务.formatted.kind, "products");
  assert.equal(usage[0].operation, "field_group");
});
