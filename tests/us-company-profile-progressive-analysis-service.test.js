const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createProfileProgressiveAnalysisService
} = require("../us-company/profile-progressive-analysis-service.js");

function createService({
  groups = "0",
  traces = [],
  auditEvents = [],
  traceUsCompanySectionState = async (stage, detail) => traces.push({ stage, detail }),
  logger = { error: () => {} }
} = {}) {
  return createProfileProgressiveAnalysisService({
    getRuntimeEnvValue: (key) => (key === "DEEPSEEK_PROGRESSIVE_GROUPS" ? groups : ""),
    createAuditRecorder: (appendAuditEvent) => ({
      record: async (type, detail) => {
        auditEvents.push({ type, detail });
        await appendAuditEvent?.(type, detail);
      }
    }),
    traceUsCompanySectionState,
    logger
  });
}

function baseParams(overrides = {}) {
  const progressEvents = [];
  const auditEvents = [];
  const traces = [];
  const service = createService({ traces, auditEvents, groups: overrides.groups || "0" });
  return {
    service,
    auditEvents,
    traces,
    progressEvents,
    params: {
      material: { title: "Acme source", companyName: "Acme AI" },
      context: { reportProgress: (event) => progressEvents.push(event) },
      fallback: { title: "Acme AI", summary: "", sections: {}, formattedSections: {} },
      config: { model: "deepseek-v4-pro" },
      apiKey: "test-key",
      modelInput: "source text",
      sourcePriorityText: "official",
      buildSystemPrompt: () => "system prompt",
      appendAuditEvent: async () => {},
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
      normalizeResult: (result) => result,
      languageService: {},
      isAbortError: () => false,
      callCompanyBasicInfoModel: async () => ({ 公司名称: "Acme AI" }),
      callCompanyFieldModel: async () => ({}),
      callCompanyFieldGroupModel: async () => ({}),
      generateCompanyFieldsOneByOne: async () => {},
      generateCompanyFieldsByGroup: async () => {},
      ...overrides.params
    }
  };
}

test("US profile progressive analysis builds basic info and field sections", async () => {
  let calledFieldCount = 0;
  const setup = baseParams({
    params: {
      generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
        calledFieldCount = fields.length;
        const field = fields.find((item) => item.name === "公司定位");
        onFieldResult({ field, result: { text: "Acme AI 是一家企业工作流 AI 公司。" } });
      }
    }
  });

  const result = await setup.service.analyzeCompanyFieldsProgressively(setup.params);

  assert.equal(calledFieldCount >= 14, true);
  assert.equal(result.sections.公司定位, "Acme AI 是一家企业工作流 AI 公司。");
  assert.deepEqual(result.companyIntroData.basicInfo, { 公司名称: "Acme AI" });
  assert.equal(result.engine, "deepseek");
  assert.equal(setup.auditEvents.some((event) => event.type === "model.deepseek.progressive_success"), true);
  assert.equal(setup.traces.some((event) => event.stage === "basic-info-generated"), true);
  assert.equal(setup.traces.some((event) => event.stage === "progressive-final"), true);
});

test("US profile progressive analysis returns null when no fields are generated", async () => {
  const setup = baseParams({
    params: {
      callCompanyBasicInfoModel: async () => ({}),
      generateCompanyFieldsOneByOne: async () => {}
    }
  });

  const result = await setup.service.analyzeCompanyFieldsProgressively(setup.params);

  assert.equal(result, null);
  assert.equal(setup.auditEvents.some((event) => event.type === "model.deepseek.progressive_fallback"), true);
  assert.equal(setup.progressEvents.some((event) => event.stage === "ai-analysis"), true);
});

test("US targeted investment analysis skips basic info and preserves existing intro data", async () => {
  let basicInfoCalls = 0;
  const setup = baseParams({
    params: {
      context: {
        targetSections: ["竞争格局与差异化", "技术与产品壁垒"],
        reportProgress: () => {}
      },
      fallback: {
        title: "Acme AI",
        summary: "Acme AI 是一家企业软件公司。",
        sections: { 核心业务: "提供企业软件。" },
        formattedSections: {},
        companyIntroData: { basicInfo: { 公司名称: "Acme AI", CEO: "Alice" } }
      },
      callCompanyBasicInfoModel: async () => {
        basicInfoCalls += 1;
        return { 公司名称: "错误改写" };
      },
      generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
        assert.deepEqual(fields.map((field) => field.name), ["竞争格局与差异化", "技术与产品壁垒"]);
        onFieldResult({
          field: fields[0],
          result: { text: "直接竞品提供公有云，公司差异在私有化部署。[S1]" }
        });
      }
    }
  });

  const result = await setup.service.analyzeCompanyFieldsProgressively(setup.params);

  assert.equal(basicInfoCalls, 0);
  assert.deepEqual(result.companyIntroData, setup.params.fallback.companyIntroData);
  assert.equal(result.sections.核心业务, "提供企业软件。");
  assert.match(result.sections.竞争格局与差异化, /私有化部署/);
  assert.equal(setup.traces.some((event) => event.stage === "basic-info-generated"), false);
});

test("US profile progressive analysis keeps generated data when audit and trace fail", async () => {
  const errors = [];
  const service = createService({
    traceUsCompanySectionState: async () => {
      throw new Error("trace unavailable");
    },
    logger: {
      error: (message, detail) => errors.push({ message, detail })
    }
  });
  const setup = baseParams({
    params: {
      appendAuditEvent: async () => {
        throw new Error("audit unavailable");
      },
      generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
        onFieldResult({
          field: fields.find((item) => item.name === "公司定位"),
          result: { text: "Acme AI builds workflow software." }
        });
      }
    }
  });

  const result = await service.analyzeCompanyFieldsProgressively(setup.params);

  assert.equal(result.sections.公司定位, "Acme AI builds workflow software.");
  assert.deepEqual(result.companyIntroData.basicInfo, { 公司名称: "Acme AI" });
  assert.equal(errors.some((item) => /audit failed/.test(item.message)), true);
  assert.equal(errors.some((item) => /trace failed/.test(item.message)), true);
});

test("US profile progressive analysis continues after basic info model failure", async () => {
  const setup = baseParams({
    params: {
      callCompanyBasicInfoModel: async () => {
        throw new Error("basic info unavailable");
      },
      generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
        onFieldResult({
          field: fields.find((item) => item.name === "公司定位"),
          result: { text: "Acme AI builds workflow software." }
        });
      }
    }
  });

  const result = await setup.service.analyzeCompanyFieldsProgressively(setup.params);

  assert.equal(result.sections.公司定位, "Acme AI builds workflow software.");
  assert.equal(setup.auditEvents.some((event) => event.type === "model.deepseek.basic_info_fallback"), true);
  assert.equal(setup.progressEvents.some((event) => event.status === "failed"), true);
});

test("US profile progressive analysis propagates caller cancellation", async () => {
  const abortError = new Error("cancelled");
  abortError.name = "AbortError";
  const setup = baseParams({
    params: {
      context: {
        signal: { aborted: true },
        reportProgress: () => {}
      },
      isAbortError: (error) => error?.name === "AbortError",
      callCompanyBasicInfoModel: async () => {
        throw abortError;
      }
    }
  });

  await assert.rejects(
    setup.service.analyzeCompanyFieldsProgressively(setup.params),
    (error) => error === abortError
  );
});

test("US progressive generation resumes persisted columns after interruption", async () => {
  let saved;
  let first = true;
  let basicCalls = 0;
  const generated = [];
  const setup = baseParams({ params: {
    context: { profileProgress: {
      restore: () => saved,
      save: async (value) => { saved = structuredClone(value); }
    } },
    callCompanyBasicInfoModel: async () => { basicCalls += 1; return { 公司名称: "Acme AI" }; },
    generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
      for (const field of fields) {
        generated.push(field.name);
        await onFieldResult({ field, result: { text: "Evidence-backed company description." } });
        if (first) { first = false; throw new Error("worker interrupted"); }
      }
    }
  } });
  await assert.rejects(setup.service.analyzeCompanyFieldsProgressively(setup.params), /worker interrupted/);
  const retainedField = saved.completedFields.find((field) => field !== "basicInfo");
  assert.ok(retainedField);
  await setup.service.analyzeCompanyFieldsProgressively(setup.params);
  assert.equal(basicCalls, 1);
  assert.equal(generated.filter((field) => field === retainedField).length, 1);
});

test("US progressive generation reopens blank fields in legacy checkpoints", async () => {
  const { progressiveCompanyFields } = require("../us-company/profile-prompt-service.js");
  const [retained, empty] = progressiveCompanyFields({}).filter(field => field.kind === "section");
  let saved = {
    completedFields: [retained.name, empty.name],
    sections: { [retained.name]: "A previously generated section." }
  };
  const attempted = [];
  const setup = baseParams({ params: {
    context: { profileProgress: {
      restore: () => saved,
      save: async value => { saved = structuredClone(value); }
    } },
    callCompanyBasicInfoModel: async () => null,
    generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
      for (const field of fields) {
        attempted.push(field.name);
        await onFieldResult({ field, result: { text: field.name === empty.name ? "Recovered content." : "" } });
      }
    }
  } });
  await setup.service.analyzeCompanyFieldsProgressively(setup.params);
  assert.equal(attempted.includes(retained.name), false);
  assert.equal(attempted.includes(empty.name), true);
  assert.equal(saved.sections[retained.name], "A previously generated section.");
  assert.equal(saved.sections[empty.name], "Recovered content.");
  assert.deepEqual(saved.completedFields, [retained.name, empty.name]);
});
