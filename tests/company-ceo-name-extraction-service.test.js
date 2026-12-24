"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ceo = require("../company/ai/company-ceo-name-extraction-service.js");

function service(events, overrides = {}) {
  return ceo.createCompanyCeoNameExtractionService({
    getModelConfig: () => ({ apiKey: "key", model: "model", provider: "deepseek" }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear() {} }), isAbortError: (error) => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.test/chat", parseJsonObject: JSON.parse,
    readRuntimeEnv: () => "", recordUsage: async () => events.push({ type: "usage" }), ...overrides
  });
}

test("CEO extraction helpers build compact evidence and dedupe model names", () => {
  const company = {
    title: "Acme", summary: "摘要", companyIntro: "正文", sections: { CEO: "Alice 是 CEO", 创始团队: "Bob 创立公司" },
    companyIntroData: { basicInfo: { CEO: "Alice", 空值: "" }, foundingTeam: { content: "Alice 创立公司" } }
  };
  const text = ceo.buildCompanyCeoExtractionText(company);
  assert.match(text, /结构化 CEO 字段：Alice/);
  const messages = ceo.buildCompanyCeoExtractionMessages(company, text);
  assert.match(messages[0].content, /子公司、子品牌、业务线/);
  assert.match(messages[1].content, /指定公司：Acme/);
  assert.deepEqual(ceo.normalizeCeoExtractionResult({ people: [{ name: " Alice " }, "Bob", { name: "Alice" }, {}] }), ["Alice", "Bob"]);
  assert.deepEqual(ceo.normalizeCeoExtractionResult({ names: ["Alice", ""] }), ["Alice"]);
  assert.deepEqual(ceo.normalizeCeoExtractionResult({}), []);
});

test("CEO extraction service skips unavailable model and returns successful names", async () => {
  const events = [];
  let instance = service(events, { getModelConfig: () => ({ requiresApiKey: true }) });
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme" }), { code: "CEO_EXTRACTION_UNAVAILABLE" });
  instance = service(events, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ people: [{ name: "Alice" }] }) } }], usage: {} }) })
  });
  const progress = [];
  assert.deepEqual(await instance.extractCompanyCeoNames({ id: "c1", title: "Acme", sections: { CEO: "Alice 是 CEO" } }, { reportProgress: (event) => progress.push(event) }), ["Alice"]);
  assert.equal(progress.length, 1);
  assert.equal(events.some(({ type }) => type === "usage"), true);
});

test("CEO extraction service audits HTTP failures and propagates aborts", async () => {
  const events = [];
  let instance = service(events, { fetchImpl: async () => ({ ok: false, status: 500 }) });
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme", sections: { CEO: "Alice" } }), { code: "CEO_EXTRACTION_FAILED" });
  assert.equal(events.some(({ type }) => type === "person.ceo_name_extraction.failed"), true);
  const abort = Object.assign(new Error("stop"), { name: "AbortError" });
  instance = service(events, { fetchImpl: async () => { throw abort; } });
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme", sections: { CEO: "Alice" } }, { signal: { aborted: true } }), (error) => error === abort);
});

test("CEO extraction reserves before HTTP, settles usage and refuses exhausted budget", async () => {
  const events = [];
  const order = [];
  let exhausted = false;
  const context = {
    modelCallOutputTokenLimit: 128,
    modelCallOperationBudgets: { person_ceo_name_extraction: 2 },
    modelCallBudget: {
      reserve: async request => {
        order.push("reserve");
        assert.equal(request.operation, "person_ceo_name_extraction");
        assert.equal(request.operationBudget, 2);
        return exhausted ? { ok: false, code: "MODEL_BUDGET_EXHAUSTED", error: "exhausted" }
          : { ok: true, reservationId: "reservation" };
      },
      settle: async result => {
        order.push("settle");
        assert.equal(result.reservationId, "reservation");
        assert.equal(result.status, "succeeded");
        assert.equal(result.actualTokens, 20);
        return { ok: true };
      }
    }
  };
  const instance = service(events, {
    fetchImpl: async (_url, request) => {
      order.push("http");
      assert.equal(JSON.parse(request.body).max_tokens, 128);
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"names":["Alice"]}' } }],
        usage: { total_tokens: 20 } }) };
    }
  });
  assert.deepEqual(await instance.extractCompanyCeoNames({ title: "Acme" }, context), ["Alice"]);
  assert.deepEqual(order, ["reserve", "http", "settle"]);
  exhausted = true;
  order.length = 0;
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme" }, context), { code: "MODEL_BUDGET_EXHAUSTED" });
  assert.deepEqual(order, ["reserve"]);
  assert.ok(events.some(event => event.type === "person.ceo_name_extraction.failed" && event.detail.reason === "exhausted"));
});

test("CEO extraction restores durable names including empty results, invalidates changes and never retries HTTP for save failure", async () => {
  for (const names of [["Alice"], []]) {
    const events = [];
    let saved = {};
    let requests = 0;
    let apiKey = "key";
    let model = "model";
    let acknowledge = true;
    const context = () => ({ radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
      modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
      checkpointData: structuredClone(saved), checkpoint: async patch => {
        if (!acknowledge) return { ok: false };
        saved = structuredClone({ ...saved, ...patch });
        return { ok: true };
      } });
    const instance = service(events, {
      getModelConfig: () => ({ apiKey, model, provider: "deepseek" }),
      fetchImpl: async () => {
        requests++;
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ names }) } }] }) };
      }
    });
    const company = { title: "Acme", sections: { CEO: "Alice 是 CEO" } };
    assert.deepEqual(await instance.extractCompanyCeoNames(company, context()), names);
    apiKey = "";
    assert.deepEqual(await instance.extractCompanyCeoNames(company, context()), names);
    assert.equal(requests, 1);
    apiKey = "new";
    model = "changed";
    assert.deepEqual(await instance.extractCompanyCeoNames(company, context()), names);
    assert.equal(requests, 2);
    acknowledge = false;
    const changedCompany = { ...company, sections: { CEO: "new evidence" } };
    const unsaved = context();
    assert.deepEqual(await instance.extractCompanyCeoNames(changedCompany, unsaved), names);
    assert(unsaved.modelCallWarnings.some(warning => warning.code === "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED"));
    assert.equal(requests, 3, "checkpoint failure must not replay successful HTTP");
    assert.deepEqual(await instance.extractCompanyCeoNames(company, context()), names);
    assert.equal(requests, 3, "failed replacement must preserve previous compatible artifact");
    assert.equal(events.some(event => event.type === "person.ceo_name_extraction.failed"), false);
  }
});

test("malformed CEO output is not persisted as a successful empty extraction", async () => {
  let saves = 0;
  const instance = service([], {
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "{}" } }] }) }),
    readRuntimeEnv: key => key === "DEEPSEEK_MODEL_MAX_ATTEMPTS" ? "1" : ""
  });
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme" }, {
    radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpoint: async () => { saves++; return { ok: true }; }
  }), { code: "CEO_EXTRACTION_FAILED" });
  assert.equal(saves, 0);
});


test("CEO progress failures preserve valid names while cancellation during saving still propagates", async () => {
  const instance = service([], { fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"names":["Alice"]}' } }] }) }) });
  const context = { reportProgress: async () => { throw new Error("progress unavailable"); } };
  assert.deepEqual(await instance.extractCompanyCeoNames({ title: "Acme" }, context), ["Alice"]);
  assert.equal(context.modelCallWarnings[0].code, "CEO_EXTRACTION_PROGRESS_UNCONFIRMED");
  const controller = new AbortController();
  await assert.rejects(instance.extractCompanyCeoNames({ title: "Acme" }, {
    signal: controller.signal, radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128, modelCallBudget: {
      reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true })
    }, checkpoint: async () => { controller.abort(new Error("cancelled during save")); throw controller.signal.reason; }
  }), /cancelled during save/);
});


test("CEO checkpoint replays model warnings and still accepts legacy name arrays", async () => {
  let saved = {}, calls = 0;
  const context = () => ({ radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: saved, checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  const instance = service([], { recordUsage: async () => { throw new Error("usage offline"); },
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"names":["Alice"]}' } }] }) }; } });
  assert.deepEqual(await instance.extractCompanyCeoNames({ title: "Acme" }, context()), ["Alice"]);
  const restarted = context();
  assert.deepEqual(await instance.extractCompanyCeoNames({ title: "Acme" }, restarted), ["Alice"]);
  assert.equal(restarted.modelCallWarnings[0].code, "MODEL_USAGE_RECORD_FAILED");
  assert.equal(calls, 1);
  const stage = saved.companyCeoNames.artifactsByStage.extracted;
  stage.names = ["Alice"];
  assert.deepEqual(await instance.extractCompanyCeoNames({ title: "Acme" }, context()), ["Alice"]);
  assert.equal(calls, 1);
});

for (const mode of ["empty", "exhausted", "unavailable"]) {
  test(`publication CEO hook preserves ${mode} model outcome without text fallback or person jobs`, async () => {
    const { createEntryPostPublishHooks } = require("../entry/entry-post-publish-hooks.js");
    const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");
    let fetched = 0;
    let saved = 0;
    const instance = service([], {
      ...(mode === "unavailable" ? { getModelConfig: () => ({ requiresApiKey: true }) } : {}),
      fetchImpl: async () => {
        fetched++;
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{"names":[]}' } }] }) };
      }
    });
    const context = { deferCompanyDirectoryClassification: true, deferExternalEffects: true,
      modelCallOutputTokenLimit: 128, radarBusinessTaskId: "task", modelCallWarnings: [],
      checkpoint: async () => { saved++; return { ok: true }; },
      modelCallBudget: {
        reserve: async () => mode === "exhausted"
          ? { ok: false, code: "MODEL_BUDGET_EXHAUSTED", error: "budget exhausted" }
          : { ok: true, reservationId: "reservation" },
        settle: async () => ({ ok: true })
      }
    };
    const company = { id: "company", type: "公司", title: "示例公司", sections: { CEO: "张三" }, status: "已发布" };
    const state = { entries: [company] };
    const hooks = createEntryPostPublishHooks({ extractCompanyCeoNames: instance.extractCompanyCeoNames,
      upsertCeoPersonsForCompany: createPersonCeoIngestService().upsertCeoPersonsForCompany,
      enqueuePersonCeoEnrichmentJobs: async () => assert.fail("no person may be enqueued")
    });
    const result = await hooks.runEntryPostPublishHooks({ state, entry: company, context });
    assert.deepEqual(state.entries, [company]);
    assert.equal(company.status, "已发布");
    assert.deepEqual(result.relatedEntries, []);
    assert.deepEqual(result.relatedJobs, []);
    assert.equal(fetched, mode === "empty" ? 1 : 0);
    assert.equal(saved, mode === "empty" ? 1 : 0, "only a successful empty result is checkpointed");
    if (mode === "empty") {
      assert.deepEqual(result.errors, []);
      assert.deepEqual(context.modelCallWarnings, []);
    } else {
      const code = mode === "exhausted" ? "MODEL_BUDGET_EXHAUSTED" : "CEO_EXTRACTION_UNAVAILABLE";
      assert.equal(result.errors[0].code, code);
      assert(context.modelCallWarnings.some(warning => warning.code === code));
      assert.equal(result.deferredEffects.some(effect => effect.kind === "ceo-enrichment"), false);
      assert.equal(result.deferredEffects.some(effect => effect.kind === "ceo-recovery"), mode === "unavailable");
      assert.equal(result.deferredEffects.some(effect => effect.kind === "company-remediation"), true);
    }
  });
}
