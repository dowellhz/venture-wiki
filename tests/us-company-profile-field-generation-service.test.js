const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createProfileFieldGenerationService
} = require("../us-company/profile-field-generation-service.js");

function createService({ failures = [] } = {}) {
  return createProfileFieldGenerationService({
    reportCompanyFieldFailure: async (detail) => failures.push(detail)
  });
}

function baseParams(overrides = {}) {
  const auditEvents = [];
  const progressEvents = [];
  return {
    auditEvents,
    progressEvents,
    fields: [
      { name: "公司定位", kind: "section", instruction: "业务定位" },
      { name: "产品与服务", kind: "section", instruction: "产品服务" }
    ],
    title: "Acme AI",
    material: { title: "Acme source" },
    context: { reportProgress: (event) => progressEvents.push(event) },
    config: { model: "deepseek-v4-pro" },
    apiKey: "test-key",
    modelInput: "source text",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system prompt",
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    languageService: {},
    isAbortError: () => false,
    ...overrides
  };
}

test("US profile field generation runs fields one by one and emits results", async () => {
  const service = createService();
  const emitted = [];
  const calls = [];
  const params = baseParams({
    onFieldResult: (item) => emitted.push(item),
    callCompanyFieldModel: async ({ field, signalWithTimeout }) => {
      calls.push({ field: field.name, hasTimeout: typeof signalWithTimeout === "function" });
      return { text: `${field.name} result` };
    }
  });

  const results = await service.generateCompanyFieldsOneByOne(params);

  assert.deepEqual(calls, [
    { field: "公司定位", hasTimeout: true },
    { field: "产品与服务", hasTimeout: true }
  ]);
  assert.deepEqual(results.map((item) => item.result.text), ["公司定位 result", "产品与服务 result"]);
  assert.deepEqual(emitted.map((item) => item.field.name), ["公司定位", "产品与服务"]);
});

test("US profile field generation reports single field failures and continues", async () => {
  const failures = [];
  const service = createService({ failures });
  const params = baseParams({
    callCompanyFieldModel: async ({ field }) => {
      if (field.name === "公司定位") throw new Error("field failed");
      return { text: `${field.name} result` };
    }
  });

  const results = await service.generateCompanyFieldsOneByOne(params);

  assert.equal(results.length, 1);
  assert.equal(results[0].field.name, "产品与服务");
  assert.equal(failures.length, 1);
  assert.equal(failures[0].field.name, "公司定位");
  assert.equal(failures[0].error.message, "field failed");
});

test("US profile field generation falls back to per-field calls when a group fails", async () => {
  const service = createService();
  const emitted = [];
  const params = baseParams({
    onFieldResult: (item) => emitted.push(item),
    callCompanyFieldGroupModel: async () => {
      throw new Error("group failed");
    },
    callCompanyFieldModel: async ({ field }) => ({ text: `${field.name} fallback` })
  });

  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(results.map((item) => item.result.text), ["公司定位 fallback", "产品与服务 fallback"]);
  assert.deepEqual(emitted.map((item) => item.field.name), ["公司定位", "产品与服务"]);
  assert.equal(params.auditEvents.some((event) => event.type === "model.deepseek.field_group_fallback"), true);
  assert.equal(params.progressEvents.some((event) => event.status === "failed" && event.fieldKind === "group"), true);
});
