"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyDirectoryCategoryClassifierService,
  buildCompanyDirectoryCategoryMessages,
  normalizeCompanyDirectoryCategoryResult,
  normalizeTaxonomyGap
} = require("../company/ai/company-directory-category-classifier-service.js");

const taxonomy = [
  { level1: "AI 与智能化", level2: ["大模型"] },
  { level1: "航空航天与低空经济", level2: ["卫星"] }
];

function createService(events = [], overrides = {}) {
  return createCompanyDirectoryCategoryClassifierService({
    getModelConfig: () => ({ apiKey: "key", model: "model", provider: "deepseek" }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    isAbortError: (error) => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    readRuntimeEnv: (name) => name === "DEEPSEEK_MODEL_RETRY_DELAY_MS" ? "0" : "",
    recordUsage: async () => events.push({ type: "usage" }),
    now: () => "2026-07-13T12:00:00.000Z",
    ...overrides
  });
}

function company() {
  return {
    id: "company_1",
    title: "瑞启深空",
    summary: "瑞启深空是一家微小卫星研发制造商，提供遥感数据情报服务。",
    sections: { 投资领域: "航空航天与低空经济：卫星" },
    companyIntro: "公司依托图 RAG 与大模型融合技术，构建遥感数据处理平台。"
  };
}

test("company directory classifier prompt distinguishes core products from adopted technology", () => {
  const messages = buildCompanyDirectoryCategoryMessages(company(), [
    { level1: "航空航天与低空经济", level2: "卫星" },
    { level1: "AI 与智能化", level2: "大模型" }
  ]);
  assert.match(messages[0].content, /辅助技术/);
  assert.match(messages[0].content, /只能输出一个最主要分类/);
  assert.match(messages[0].content, /已有分类语义包含/);
  assert.match(messages[0].content, /环境检测、污水或固废处理/);
  assert.match(messages[0].content, /卫星公司用大模型处理遥感数据/);
  assert.match(messages[0].content, /睡眠、医疗、教育、消费、硬件等产品/);
  assert.match(messages[0].content, /销售智能床垫、智能枕头、可穿戴设备/);
  assert.match(messages[0].content, /核心产品对外销售的上游厂商/);
  assert.match(messages[0].content, /完整消费硬件即使内置 AI/);
  assert.match(messages[0].content, /市场切入、数据验证、试点或商业化入口/);
  assert.match(messages[0].content, /抗衰老药企先从宠物药切入/);
  assert.match(messages[0].content, /不代表主营属于 Web3/);
  assert.match(messages[0].content, /taxonomyGap/);
  assert.match(messages[1].content, /航空航天与低空经济 \/ 卫星/);
  assert.doesNotMatch(messages[1].content, /投资领域：/);
  assert.doesNotMatch(messages[1].content, /所属行业：/);
  assert.doesNotMatch(messages[1].content, /公司正文：/);
});

test("company directory classifier accepts only candidate categories with confidence", () => {
  const result = normalizeCompanyDirectoryCategoryResult({
    categories: [
      { level1: "航空航天与低空经济", level2: "卫星", confidence: 0.97, reason: "主营卫星" },
      { level1: "AI 与智能化", level2: "大模型", confidence: 0.93, reason: "同时使用" },
      { level1: "其他", level2: "未知", confidence: 1 }
    ],
    rejected: [{ level1: "AI 与智能化", level2: "大模型", reason: "仅为辅助技术" }]
  }, [
    { level1: "航空航天与低空经济", level2: "卫星" },
    { level1: "AI 与智能化", level2: "大模型" }
  ]);
  assert.deepEqual(result.categories, [{
    level1: "航空航天与低空经济",
    level2: "卫星",
    reason: "主营卫星",
    confidence: 0.97
  }]);
  assert.equal(result.rejected[0].reason, "仅为辅助技术");
});

test("company directory classifier persists an AI decision for ambiguous rule candidates", async () => {
  const events = [];
  const service = createService(events, {
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        usage: { input_tokens: 10, output_tokens: 5 },
        choices: [{ message: { content: JSON.stringify({
          categories: [{ level1: "航空航天与低空经济", level2: "卫星", confidence: 0.97, reason: "主营微小卫星研发制造" }],
          rejected: [{ level1: "AI 与智能化", level2: "大模型", reason: "仅用于遥感数据处理" }]
        }) } }]
      })
    })
  });
  const result = await service.classifyCompanyDirectory(company(), taxonomy);
  assert.equal(result.method, "ai");
  assert.equal(result.categories[0].level2, "卫星");
  assert.equal(result.rejected[0].level2, "大模型");
  assert.match(result.sourceSignature, /^v2_/);
  assert.equal(events.some((event) => event.type === "usage"), true);
});

test("company directory classifier only skips unambiguous results in explicit heuristic mode", async () => {
  let called = false;
  const service = createService([], {
    fetchImpl: async () => {
      called = true;
      return { ok: true, json: async () => ({}) };
    }
  });
  const result = await service.classifyCompanyDirectory({
    title: "单一公司",
    summary: "单一公司是一家专注于微小卫星研发制造的企业。"
  }, taxonomy, { candidateMode: "heuristic" });
  assert.equal(result, null);
  assert.equal(called, false);
});

test("company directory classifier asks the model to confirm a single large-model candidate", async () => {
  let called = false;
  const service = createService([], {
    fetchImpl: async () => {
      called = true;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            categories: [{
              level1: "AI 与智能化",
              level2: "大模型",
              confidence: 0.95,
              reason: "主营自研通用模型 API"
            }]
          }) } }]
        })
      };
    }
  });

  const result = await service.classifyCompanyDirectory({
    title: "模型服务公司",
    summary: "公司面向开发者提供自研通用大模型 API 与 MaaS 服务。"
  }, taxonomy);

  assert.equal(called, true);
  assert.equal(result.categories[0].level2, "大模型");
});

test("company directory classifier can classify from the complete taxonomy for overseas companies", async () => {
  let called = false;
  const service = createService([], {
    fetchImpl: async () => {
      called = true;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            categories: [{ level1: "航空航天与低空经济", level2: "卫星", confidence: 0.98, reason: "主营可重复使用航天器" }]
          }) } }]
        })
      };
    }
  });
  const result = await service.classifyCompanyDirectory({
    title: "Blue Origin",
    summary: "专注于可重复使用航天技术的航天公司。"
  }, taxonomy, { candidateMode: "taxonomy" });
  assert.equal(called, true);
  assert.equal(result.categories[0].level1, "航空航天与低空经济");
});

test("company directory classifier normalizes duplicates, confidence bounds and invalid collections", () => {
  const candidates = [
    { level1: "A", level2: "One" },
    { level1: "B", level2: "Two" },
    { level1: "C", level2: "Three" }
  ];
  const result = normalizeCompanyDirectoryCategoryResult({
    categories: [
      { level1: " A ", level2: " One ", confidence: 2, reason: "  strong   reason " },
      { level1: "A", level2: "One", confidence: 1 },
      { level1: "B", level2: "Two", confidence: "bad" },
      { level1: "C", level2: "Three", confidence: -1 },
      null
    ],
    rejected: "invalid"
  }, candidates);
  assert.deepEqual(result.categories, [{ level1: "A", level2: "One", reason: "strong reason", confidence: 1 }]);
  assert.deepEqual(result.rejected, []);
  assert.deepEqual(normalizeCompanyDirectoryCategoryResult({}, candidates), {
    categories: [],
    rejected: [],
    taxonomyGap: null
  });
});

test("company directory classifier accepts a high-confidence child-category gap only after selecting unclassified", () => {
  const fullTaxonomy = [
    ...taxonomy,
    { level1: "金融科技", level2: ["财富管理"] },
    { level1: "其他", level2: ["未明确领域"] }
  ];
  const gap = normalizeTaxonomyGap({
    level1: "金融科技",
    proposedLevel2: "跨境支付",
    confidence: 0.92,
    reason: "主营跨境收付款服务，现有子类均不够准确"
  }, [{ level1: "其他", level2: "未明确领域" }], [
    { level1: "金融科技", level2: ["财富管理"] },
    { level1: "其他", level2: ["未明确领域"] }
  ]);
  assert.equal(gap.proposedLevel2, "跨境支付");

  const result = normalizeCompanyDirectoryCategoryResult({
    categories: [{ level1: "其他", level2: "未明确领域", confidence: 0.96, reason: "没有合适子类" }],
    taxonomyGap: {
      level1: "金融科技",
      proposedLevel2: "跨境支付",
      confidence: 0.92,
      reason: "主营跨境收付款服务"
    }
  }, fullTaxonomy.flatMap((item) => item.level2.map((level2) => ({ level1: item.level1, level2 }))), fullTaxonomy);
  assert.equal(result.taxonomyGap.proposedLevel2, "跨境支付");
  assert.equal(normalizeTaxonomyGap({
    level1: "金融科技",
    proposedLevel2: "跨境支付",
    confidence: 0.99
  }, [{ level1: "金融科技", level2: "财富管理" }], fullTaxonomy), null);
});

test("company directory classifier skips unavailable credentials unless provider allows anonymous calls", async () => {
  let called = 0;
  let service = createService([], {
    getModelConfig: () => ({ apiKey: "", model: "model" }),
    fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ choices: [] }) }; }
  });
  assert.equal(await service.classifyCompanyDirectory(company(), taxonomy), null);
  assert.equal(called, 0);

  service = createService([], {
    getModelConfig: () => ({ apiKey: "", model: "model", requiresApiKey: false }),
    fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ choices: [{ message: { content: "{}" } }] }) }; }
  });
  assert.equal(await service.classifyCompanyDirectory(company(), taxonomy), null);
  assert.equal(called, 2);
});

test("company directory classifier audits HTTP and parsing failures", async () => {
  for (const [response, reason] of [
    [{ ok: false, status: 503 }, /HTTP 503/],
    [{ ok: true, json: async () => ({ choices: [{ message: { content: "invalid" } }] }) }, /Unexpected token|JSON/]
  ]) {
    const events = [];
    const service = createService(events, { fetchImpl: async () => response });
    assert.equal(await service.classifyCompanyDirectory(company(), taxonomy, { actor: "worker" }), null);
    const failed = events.find(({ type }) => type === "company.directory_category_classification.failed");
    assert.match(failed.detail.reason, reason);
    assert.equal(failed.detail.actor, "worker");
  }
});

test("company directory classifier retries an empty normalized result", async () => {
  let calls = 0;
  const events = [];
  const service = createService(events, {
    readRuntimeEnv: (name) => name === "DEEPSEEK_MODEL_MAX_ATTEMPTS" ? "2" : "0",
    fetchImpl: async () => {
      calls += 1;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: calls === 1
            ? JSON.stringify({ categories: [] })
            : JSON.stringify({ categories: [{
                level1: "航空航天与低空经济",
                level2: "卫星",
                confidence: 0.95,
                reason: "主营卫星研发制造"
              }] }) } }]
        })
      };
    }
  });

  const result = await service.classifyCompanyDirectory(company(), taxonomy);

  assert.equal(calls, 2);
  assert.equal(result.categories[0].level2, "卫星");
  assert.equal(events.some(({ type }) => type === "model.deepseek.request_retry"), true);
});

test("company directory classifier propagates aborts", async () => {
  const abort = Object.assign(new Error("stop"), { name: "AbortError" });
  const service = createService([], { fetchImpl: async () => { throw abort; } });
  await assert.rejects(() => service.classifyCompanyDirectory(company(), taxonomy), (error) => error === abort);
  const signalAbort = createService([], { fetchImpl: async () => { throw new Error("stop"); } });
  await assert.rejects(() => signalAbort.classifyCompanyDirectory(company(), taxonomy, { signal: { aborted: true } }), /stop/);
});

test("company directory classifier prompt covers missing structured fields", () => {
  const messages = buildCompanyDirectoryCategoryMessages({ title: "", companyIntroData: { basicInfo: {} }, sections: {} }, [
    { level1: "A", level2: "One" },
    { level1: "B", level2: "Two" }
  ]);
  assert.match(messages[1].content, /公司：/);
  assert.match(messages[1].content, /1\. A \/ One/);
});

test("budgeted classification restores durable results with original time and invalidates evidence/model/taxonomy changes", async () => {
  let saved = {};
  let requests = 0;
  let config = { apiKey: "key", model: "model", provider: "deepseek" };
  let acknowledge = true;
  const context = () => ({ radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(saved), checkpoint: async patch => {
      if (!acknowledge) return { ok: false };
      saved = structuredClone({ ...saved, ...patch }); return { ok: true };
    } });
  const deps = { getModelConfig: () => config, fetchImpl: async () => {
    requests++;
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      categories: [{ level1: "航空航天与低空经济", level2: "卫星", confidence: 0.9, reason: "主营卫星" }]
    }) } }] }) };
  } };
  const first = await createService([], deps).classifyCompanyDirectory(company(), taxonomy, context());
  assert.ok(first);
  config = { ...config, apiKey: "" };
  const restored = await createService([], { ...deps, now: () => "later" }).classifyCompanyDirectory(company(), taxonomy, context());
  assert.deepEqual(restored, first);
  assert.equal(requests, 1);
  config = { ...config, apiKey: "new", model: "changed" };
  assert.ok(await createService([], deps).classifyCompanyDirectory(company(), taxonomy, context()));
  assert.equal(requests, 2);
  const updatedTaxonomy = [...taxonomy, { level1: "新领域", level2: ["新方向"] }];
  assert.ok(await createService([], deps).classifyCompanyDirectory(company(), updatedTaxonomy, context()));
  assert.equal(requests, 3);
  acknowledge = false;
  assert.equal(await createService([], deps).classifyCompanyDirectory({ ...company(), summary: "新证据" }, updatedTaxonomy, context()), null);
  assert.equal(requests, 4, "checkpoint rejection must not retry successful HTTP");
  assert.ok(await createService([], deps).classifyCompanyDirectory(company(), updatedTaxonomy, context()));
  assert.equal(requests, 4, "failed replacement cannot overwrite the previous compatible result");
  const controller = new AbortController(); controller.abort();
  await assert.rejects(createService([], deps).classifyCompanyDirectory(company(), updatedTaxonomy, { ...context(), signal: controller.signal }));
  assert.equal(requests, 4);
});

test("classification worker retries failed persistence using the saved model result", async () => {
  const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");
  let saved = {};
  let requests = 0;
  let writes = 0;
  const classifier = createService([], { fetchImpl: async () => {
    requests++;
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      categories: [{ level1: "航空航天与低空经济", level2: "卫星", confidence: 0.9 }]
    }) } }] }) };
  } });
  const context = () => ({ radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(saved), checkpoint: async patch => {
      saved = structuredClone({ ...saved, ...patch }); return { ok: true };
    } });
  const worker = () => createCompanyDirectoryClassificationJobService({
    readEntry: async () => ({ ...company(), type: "公司", status: "已发布" }), readTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: classifier.classifyCompanyDirectory,
    persistClassification: async () => {
      assert.ok(saved.companyDirectoryClassification.completedStages.includes("classified"));
      writes++;
      return writes === 1 ? { ok: false, error: "temporary persistence failure" } : { ok: true };
    }
  });
  const job = { id: "job", payload: { entryId: company().id } };
  assert.equal((await worker().runJob({ job, context: context() })).ok, false);
  assert.equal((await worker().runJob({ job, context: context() })).ok, true);
  assert.equal(requests, 1);
  assert.equal(writes, 2);
});

test("leased classification child reuses confirmed parent artifact after uncertain persistence", async () => {
  const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");
  let job = { id: "parent", payload: { entryId: company().id, attempt: 1, retryLimit: 2 }, checkpoint: {} };
  let child;
  let requests = 0;
  let writes = 0;
  const classifier = createService([], { fetchImpl: async () => {
    requests++;
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      categories: [{ level1: "航空航天与低空经济", level2: "卫星", confidence: 0.9 }]
    }) } }] }) };
  } });
  const run = () => createCompanyDirectoryClassificationJobService({
    now: () => "2026-09-29T00:06:00Z",
    readEntry: async () => ({ ...company(), type: "公司", status: "已发布" }), readTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: classifier.classifyCompanyDirectory,
    persistClassification: async () => {
      writes++;
      if (writes === 1) throw Object.assign(new Error("connection lost"), { code: "ECONNRESET" });
      return { ok: true };
    },
    enqueueOwnedRetry: async (_execution, { decideRetry }) => {
      const decision = decideRetry(structuredClone(job), "2026-09-29T00:00:00Z");
      child = decision.job;
      return decision;
    }
  }).runJob({ job, context: { executionLease: { jobId: job.id, leaseId: "owner" },
    radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(job.checkpoint), checkpoint: async patch => {
      job.checkpoint = structuredClone({ ...job.checkpoint, ...patch }); return { ok: true };
    } } });
  assert.equal((await run()).status, "retry_enqueued");
  assert.notEqual(child.id, job.id);
  assert.equal(child.payload.attempt, 2);
  job = child;
  assert.equal((await run()).ok, true);
  assert.equal(requests, 1);
  assert.equal(writes, 2);
});
