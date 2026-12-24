"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyProfileFieldGenerationService } = require("../company/ai/company-profile-field-generation-service.js");

function baseParams(overrides = {}) {
  const audits = [];
  const progress = [];
  return {
    audits,
    progress,
    fields: [
      { name: "摘要", kind: "summary" },
      { name: "公司简介", kind: "section" },
      { name: "CEO", kind: "section" }
    ],
    title: "Acme",
    material: { title: "memo.pdf" },
    context: { reportProgress: (event) => progress.push(event) },
    config: { model: "model-x" },
    apiKey: "key",
    modelInput: "source",
    sourcePriorityText: "upload",
    buildSystemPrompt: () => "system",
    signalWithTimeout: () => ({ clear: () => {} }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    languageService: {},
    isAbortError: (error) => error?.name === "AbortError",
    ...overrides
  };
}

test("company field generation keeps group order and fills missing group fields", async () => {
  const emitted = [];
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const params = baseParams({
    onFieldResult: (item) => emitted.push(item),
    callCompanyFieldGroupModel: async ({ group }) => group.name === "概览与定位"
      ? { 摘要: { text: "summary" } }
      : { CEO: { text: "Alice" } }
  });
  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(results.map((item) => [item.field.name, item.result.text || ""]), [
    ["摘要", "summary"],
    ["公司简介", ""],
    ["CEO", "Alice"]
  ]);
  assert.deepEqual(emitted, results);
});

test("company field generation falls back per field and reports fallback failures", async () => {
  const failures = [];
  const service = createCompanyProfileFieldGenerationService({
    reportCompanyFieldFailure: async (detail) => failures.push(detail)
  });
  const params = baseParams({
    fields: [{ name: "摘要" }, { name: "公司简介" }],
    callCompanyFieldGroupModel: async () => { throw new Error("group failed"); },
    callCompanyFieldModel: async ({ field }) => {
      if (field.name === "摘要") throw new Error("field failed");
      return { text: "intro fallback" };
    }
  });
  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(results.map((item) => item.result.text), ["intro fallback"]);
  assert.equal(failures[0].field.name, "摘要");
  assert.equal(params.audits.some((event) => event.type === "model.deepseek.field_group_fallback"), true);
  assert.equal(params.progress.some((event) => event.status === "failed"), true);
});

test("company field generation propagates abort from a single field", async () => {
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => assert.fail("must not report abort") });
  const error = Object.assign(new Error("aborted"), { name: "AbortError" });
  await assert.rejects(service.generateCompanyFieldsOneByOne(baseParams({
    fields: [{ name: "CEO" }],
    context: { signal: { aborted: true } },
    callCompanyFieldModel: async () => { throw error; }
  })), (received) => received === error);
});

test("company field generation propagates abort from a group without fallback", async () => {
  let fallbackCalls = 0;
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const error = Object.assign(new Error("aborted"), { name: "AbortError" });
  await assert.rejects(service.generateCompanyFieldsByGroup(baseParams({
    fields: [{ name: "CEO" }],
    context: { signal: { aborted: true } },
    callCompanyFieldGroupModel: async () => { throw error; },
    callCompanyFieldModel: async () => { fallbackCalls += 1; return {}; }
  })), (received) => received === error);
  assert.equal(fallbackCalls, 0);
});

test("company field generation only falls back critical facts after a group timeout", async () => {
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const fallbackCalls = [];
  const timeout = Object.assign(new Error("group timeout"), { code: "MODEL_REQUEST_TIMEOUT" });
  const params = baseParams({
    fields: [{ name: "CEO" }, { name: "核心业务" }],
    callCompanyFieldGroupModel: async () => { throw timeout; },
    callCompanyFieldModel: async ({ field }) => {
      fallbackCalls.push(field.name);
      return { text: `${field.name} fallback` };
    }
  });

  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(fallbackCalls, ["CEO"]);
  assert.deepEqual(results.map((item) => item.field.name), ["CEO"]);
  assert.deepEqual(params.audits.find((event) => (
    event.type === "model.deepseek.field_group_fallback"
  )).detail.fallbackFields, ["CEO"]);
});

test("company field generation falls back noncritical fields during targeted remediation", async () => {
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const fallbackCalls = [];
  const timeout = Object.assign(new Error("group timeout"), { code: "MODEL_REQUEST_TIMEOUT" });
  const params = baseParams({
    fields: [{ name: "经营进展" }, { name: "产品与服务" }],
    context: { restrictAnalysisToTargetFields: true },
    callCompanyFieldGroupModel: async () => { throw timeout; },
    callCompanyFieldModel: async ({ field }) => {
      fallbackCalls.push(field.name);
      return { text: `${field.name} fallback` };
    }
  });

  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(fallbackCalls.sort(), ["产品与服务", "经营进展"].sort());
  assert.deepEqual(results.map((item) => item.field.name).sort(), fallbackCalls);
});

test("company field validation repairs critical fields but clears noncritical invalid output without another call", async () => {
  const validationCalls = [];
  const fieldCalls = [];
  const service = createCompanyProfileFieldGenerationService({
    reportCompanyFieldFailure: async () => {},
    fieldContentValidationService: {
      validate: ({ field, result, attempt }) => {
        validationCalls.push({ field: field.name, text: result.text, attempt });
        return attempt === 1
          ? { action: "retry", reason: "invalid" }
          : { action: result.text.includes("repaired") ? "accept" : "clear", reason: "still invalid" };
      }
    }
  });
  const params = baseParams({
    fields: [{ name: "CEO" }, { name: "核心业务" }],
    callCompanyFieldGroupModel: async ({ group }) => Object.fromEntries(
      group.fields.map((field) => [field.name, { text: `${field.name} invalid` }])
    ),
    callCompanyFieldModel: async ({ field }) => {
      fieldCalls.push(field.name);
      return { text: `${field.name} repaired` };
    }
  });

  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(fieldCalls, ["CEO"]);
  assert.equal(results.find((item) => item.field.name === "CEO").result.text, "CEO repaired");
  assert.equal(results.find((item) => item.field.name === "核心业务").result.text, "");
  assert.equal(validationCalls.filter((item) => item.field === "核心业务").length, 2);
});

test("company field generation opens its circuit after three consecutive group timeouts", async () => {
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const timeout = Object.assign(new Error("group timeout"), { code: "MODEL_REQUEST_TIMEOUT" });
  let groupCalls = 0;
  const params = baseParams({
    fields: [
      { name: "摘要" },
      { name: "财务与经营数据" },
      { name: "行业地位" },
      { name: "风险与问题" }
    ],
    callCompanyFieldGroupModel: async () => {
      groupCalls += 1;
      throw timeout;
    },
    callCompanyFieldModel: async () => assert.fail("noncritical timeout fallback must not call fields")
  });

  const results = await service.generateCompanyFieldsByGroup(params);

  assert.deepEqual(results, []);
  assert.equal(groupCalls, 3);
  assert.equal(params.audits.filter((event) => (
    event.type === "model.deepseek.company_profile_circuit_open"
  )).length, 1);
  assert.equal(params.audits.some((event) => (
    event.type === "model.deepseek.company_profile_circuit_skip"
  )), true);
});

test("company field generation recovers a timed-out financing field from structured material", async () => {
  const recovered = {
    text: "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 |\n| --- | --- | --- | --- | --- |\n| 2026年8月 | A轮 | - | 测试资本 | - |",
    formatted: { kind: "financingData", section: "融资历史", rounds: [{ round: "A轮" }] },
    fieldRecovery: { kind: "structured_financing_radar_candidate" }
  };
  const service = createCompanyProfileFieldGenerationService({
    reportCompanyFieldFailure: async () => {},
    fieldFallbackService: { recover: ({ field }) => field.name === "融资历史" ? recovered : null }
  });
  const emitted = [];
  const timeout = Object.assign(new Error("field timeout"), { code: "MODEL_REQUEST_TIMEOUT" });
  const params = baseParams({
    fields: [{ name: "融资历史", kind: "section" }],
    onFieldResult: (item) => emitted.push(item),
    callCompanyFieldModel: async () => { throw timeout; }
  });

  const results = await service.generateCompanyFieldsOneByOne(params);

  assert.equal(results[0].result, recovered);
  assert.equal(emitted[0].result, recovered);
  assert.equal(params.audits.some((event) => event.type === "model.company_field.structured_fallback"), true);
});

test("structured recovery and circuit skip retain content when every failure observer throws", async () => {
  const { createCompanyProfileRecoveryPolicy } = require("../company/ai/company-profile-model-policy.js");
  let calls = 0; const emitted = []; let state;
  const service = createCompanyProfileFieldGenerationService({
    reportCompanyFieldFailure: async () => { throw new Error("failure reporter offline"); },
    fieldFallbackService: { recover: async ({ field }) => ({ text: `${field.name} recovered`, fieldRecovery: { kind: "fixture" } }) }
  });
  const params = baseParams({
    fields: [{ name: "本轮融资" }, { name: "融资历史" }],
    recoveryPolicy: createCompanyProfileRecoveryPolicy({ maxConsecutiveTimeouts: 1 }),
    context: { reportProgress: async () => { throw new Error("progress offline"); } },
    appendAuditEvent: () => { throw new Error("audit offline"); },
    callCompanyFieldModel: async () => { calls++; throw Object.assign(new Error("timeout"), { code: "MODEL_REQUEST_TIMEOUT" }); },
    onFieldResult: item => emitted.push(item), onGenerationState: value => { state = value; }
  });
  const results = await service.generateCompanyFieldsOneByOne(params);
  assert.equal(calls, 1); assert.equal(state.open, true); assert.equal(state.timeoutFailures, 1);
  assert.deepEqual(results.map(item => item.result.text), ["本轮融资 recovered", "融资历史 recovered"]);
  assert.deepEqual(emitted, results);
  assert(params.context.modelCallWarnings.some(w => w.code === "COMPANY_FIELD_FAILURE_REPORT_FAILED"));
  assert(params.context.modelCallWarnings.some(w => w.code === "COMPANY_ANALYSIS_AUDIT_FAILED"));
  assert(params.context.modelCallWarnings.some(w => w.code === "COMPANY_ANALYSIS_PROGRESS_FAILED"));
});

test("group fallback still executes its bounded field recovery when reporting fails", async () => {
  let groupCalls = 0, fieldCalls = 0;
  const service = createCompanyProfileFieldGenerationService({ reportCompanyFieldFailure: async () => {} });
  const params = baseParams({ fields: [{ name: "CEO", kind: "section" }],
    appendAuditEvent: async () => { throw new Error("audit offline"); },
    context: { reportProgress: () => { throw new Error("progress offline"); } },
    callCompanyFieldGroupModel: async () => { groupCalls++; throw new Error("group unavailable"); },
    callCompanyFieldModel: async () => { fieldCalls++; return { text: "Confirmed CEO" }; }
  });
  const results = await service.generateCompanyFieldsByGroup(params);
  assert.equal(results[0].result.text, "Confirmed CEO");
  assert.equal(groupCalls, 1); assert.equal(fieldCalls, 1);
  assert.equal(params.context.modelCallWarnings.length, 2);
});
