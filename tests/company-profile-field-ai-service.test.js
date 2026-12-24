const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildFieldGroupMessages,
  buildFieldMessages,
  createCompanyProfileFieldAiService
} = require("../company/ai/company-profile-field-ai-service.js");

function createService(overrides = {}) {
  return createCompanyProfileFieldAiService({
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    modelRequestUrl: () => "https://api.example.com/chat/completions",
    parseJsonObject: (value) => JSON.parse(value),
    languageService: {
      translateGeneratedCompanyTextIfNeeded: async ({ text }) => `translated:${text}`
    },
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    ...overrides
  });
}

test("company profile field AI prompt forbids cross-section dumps in financial field", () => {
  const messages = buildFieldMessages({
    field: { name: "财务与经营数据", instruction: "财务数据" },
    title: "逸文科技Even Realities",
    material: { title: "source" },
    fieldModelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });

  assert.match(messages[0].content, /只输出当前字段正文/);
  assert.match(messages[0].content, /不得输出其它 Wiki 栏目名/);
  assert.match(messages[0].content, /字段强证据片段/);
  assert.match(messages[0].content, /不是来源正文/);
  assert.match(messages[0].content, /必须写 AI Agent/);
  assert.match(messages[0].content, /财务与经营数据只写收入、利润、毛利/);
  assert.match(messages[0].content, /只有融资、投资方、估值、行业、产品或业务描述时 text 必须返回空字符串/);
});

test("company profile field group prompt keeps each field isolated", () => {
  const messages = buildFieldGroupMessages({
    group: {
      name: "财务与融资",
      fields: [
        { name: "财务与经营数据", instruction: "财务数据" },
        { name: "本轮融资", instruction: "融资详情" }
      ]
    },
    title: "逸文科技Even Realities",
    material: { title: "source" },
    groupModelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt"
  });

  assert.match(messages[0].content, /每个键只输出对应字段正文/);
  assert.match(messages[0].content, /不得在某个字段里输出其它 Wiki 栏目名/);
  assert.match(messages[0].content, /当前字段组/);
  assert.match(messages[0].content, /禁止写入任何字段 text/);
  assert.match(messages[0].content, /必须写 AI Agent/);
});

test("company profile financing group prompt uses the grouped response schema", () => {
  const messages = buildFieldGroupMessages({
    group: {
      name: "本轮融资",
      fields: [{ name: "本轮融资", instruction: "融资详情" }]
    },
    title: "Acme",
    material: { title: "source" },
    groupModelInput: "Acme raised $40M in a Series C.",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  });

  assert.match(messages[0].content, /\{"本轮融资":\{"text":/);
});

test("company profile field prompt covers financing and ordinary field instructions", () => {
  const base = {
    title: "Acme",
    material: { title: "source" },
    fieldModelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  };
  const financing = buildFieldMessages({ ...base, field: { name: "融资历史", instruction: "rounds" } });
  const ordinary = buildFieldMessages({ ...base, field: { name: "核心业务", instruction: "business" } });
  assert.match(financing[0].content, /完整轮次以 formatted\.rounds 为准/);
  assert.match(ordinary[0].content, /输出 JSON 对象/);
  assert.doesNotMatch(ordinary[0].content, /完整轮次以 formatted\.rounds 为准/);
});

test("company profile moat prompt carries the StartupResearch evidence contract", () => {
  const messages = buildFieldMessages({
    field: { name: "技术与产品壁垒", instruction: "壁垒" },
    title: "Acme",
    material: { title: "source" },
    fieldModelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  });

  assert.match(messages[0].content, /StartupResearch 公开公司样本/);
  assert.match(messages[0].content, /分析结构参考，不是目标公司的事实来源/);
  assert.match(messages[0].content, /evidenceQuotes/);
});

test("company profile field AI calls model translates text reports progress and usage", async () => {
  const requests = [];
  const progress = [];
  const usage = [];
  const service = createService({
    readRuntimeEnv: (key) => key === "DEEPSEEK_FIELD_TIMEOUT_MS" ? "1234" : "",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          usage: { input_tokens: 2, output_tokens: 1 },
          choices: [{ message: { content: JSON.stringify({ text: "field text", formatted: { rows: [] } }) } }]
        })
      };
    },
    recordUsage: async (...args) => usage.push(args)
  });
  const result = await service.callCompanyFieldModel({
    field: { name: "核心业务", kind: "section", instruction: "business" },
    title: "Acme",
    material: { title: "source", text: "body" },
    context: { reportProgress: (event) => progress.push(event) },
    config: { provider: "openai", model: "model" },
    apiKey: "secret",
    modelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  });
  assert.equal(result.text, "translated:field text");
  assert.deepEqual(result.formatted, { rows: [] });
  assert.equal(progress[0].status, "pending");
  assert.equal(requests[0].url, "https://api.example.com/chat/completions");
  assert.match(requests[0].options.headers.Authorization, /secret/);
  assert.equal(usage[0][1].operation, "field");
});

test("company profile field group AI translates normalized populated and empty fields", async () => {
  const translated = [];
  const service = createService({
    languageService: {
      translateGeneratedCompanyTextIfNeeded: async (input) => {
        translated.push(input.fieldName);
        return `zh:${input.text}`;
      }
    },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({
        CEO: { text: "Alice" },
        核心业务: { text: "" }
      }) } }] })
    })
  });
  const group = {
    key: "team",
    name: "团队",
    fields: [
      { name: "CEO", instruction: "leader" },
      { name: "核心业务", instruction: "business" },
      { name: "观点", instruction: "opinion" }
    ]
  };
  const result = await service.callCompanyFieldGroupModel({
    group,
    title: "Acme",
    material: { title: "source", text: "body" },
    context: {},
    config: { model: "model" },
    apiKey: "secret",
    modelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  });
  assert.equal(result.CEO.text, "zh:Alice");
  assert.deepEqual(translated, ["CEO", "核心业务", "观点"]);
  assert.equal(result.观点.text, "zh:");
});

test("company profile field AI honors pre-aborted contexts", async () => {
  const aborted = new Error("cancelled");
  const context = { signal: { throwIfAborted: () => { throw aborted; } } };
  const service = createService();
  const common = {
    title: "Acme",
    material: { title: "source" },
    context,
    config: { model: "model" },
    apiKey: "secret",
    modelInput: "body",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system"
  };
  await assert.rejects(service.callCompanyFieldModel({ ...common, field: { name: "CEO", instruction: "leader" } }), (error) => error === aborted);
  await assert.rejects(service.callCompanyFieldGroupModel({ ...common, group: { name: "team", fields: [] } }), (error) => error === aborted);
});

test("single field and field group restore separate responses before normalization", async () => {
  let saved = {}, calls = 0;
  const service = createService({ fetchImpl: async () => {
    calls++;
    const content = calls === 1 ? { text: "single" } : { 核心业务: { text: "group" } };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  } });
  const params = () => ({ title: "Acme", material: { title: "source" }, config: { model: "m" }, apiKey: "key",
    modelInput: "Acme provides enterprise software.", sourcePriorityText: "official", buildSystemPrompt: () => "system",
    context: { jobId: "job", checkpointData: structuredClone(saved), checkpoint: async patch => { saved = { ...saved, ...structuredClone(patch) }; return { ok: true }; } } });
  const field = { name: "核心业务", kind: "section", instruction: "业务" };
  const single = () => service.callCompanyFieldModel({ ...params(), field });
  const group = () => service.callCompanyFieldGroupModel({ ...params(), group: { key: "business", name: "业务", fields: [field] } });
  assert.equal((await single()).text, "translated:single");
  assert.equal((await group()).核心业务.text, "translated:group");
  assert.equal((await single()).text, "translated:single");
  assert.equal((await group()).核心业务.text, "translated:group");
  assert.equal(calls, 2); assert.equal(Object.keys(saved).length, 2);
});
