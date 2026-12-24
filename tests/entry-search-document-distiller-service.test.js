"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntrySearchDocumentDistillerService,
  normalizeDistillationArtifact
} = require("../ai/entry-search-document-distiller-service.js");

test("entry search distiller normalizes a bounded structured artifact", async () => {
  const requests = [];
  const service = createEntrySearchDocumentDistillerService({
    getModelConfig: () => ({
      apiKey: "secret",
      baseUrl: "https://model.test/v1",
      model: "deepseek-test"
    }),
    appendAuditEvent: async () => {},
    signalWithTimeout: (signal) => ({ signal, clear: () => {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                oneLinePositioning: " 具身智能行业研究 ",
                keyConclusions: ["结论一", "结论一"],
                entities: ["公司A"],
                productsAndTechnologies: ["机器人基础模型"],
                keywords: Array.from({ length: 20 }, (_, index) => `关键词${index}`)
              })
            }
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5 }
        })
      };
    },
    recordUsage: async () => {}
  });

  const result = await service.distillSearchDocument({
    id: "industry_1",
    title: "具身智能",
    type: "行业",
    companyIntro: "正文"
  });

  assert.equal(result.ok, true);
  assert.equal(result.model, "deepseek-test");
  assert.deepEqual(result.artifact.keyConclusions, ["结论一"]);
  assert.equal(result.artifact.keywords.length, 12);
  assert.equal(requests[0].url, "https://model.test/v1/chat/completions");
});

test("entry search distiller fails explicitly when model config is unavailable", async () => {
  const service = createEntrySearchDocumentDistillerService({
    getModelConfig: () => ({ apiKey: "", requiresApiKey: true }),
    appendAuditEvent: async () => {},
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  });

  const result = await service.distillSearchDocument({
    id: "industry_1",
    title: "具身智能",
    type: "行业",
    companyIntro: "正文"
  });

  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
});

test("distillation artifact drops malformed values", () => {
  assert.deepEqual(normalizeDistillationArtifact({
    oneLinePositioning: null,
    keyConclusions: "not-array",
    entities: [null, " 公司A "]
  }), {
    oneLinePositioning: "",
    keyConclusions: [],
    entities: ["公司A"],
    productsAndTechnologies: [],
    keywords: []
  });
});

test("entry search distiller restores a confirmed model response after service reconstruction", async () => {
  let requests = 0;
  const checkpointData = {};
  const context = {
    jobId: "entry-search-index-job-1",
    checkpointData,
    modelResultCheckpointLimits: { maxUnits: 16, maxBytes: 1024 * 1024 },
    checkpoint: async patch => {
      Object.assign(checkpointData, structuredClone(patch));
      return { ok: true };
    }
  };
  const createService = () => createEntrySearchDocumentDistillerService({
    getModelConfig: () => ({ apiKey: "secret", model: "fixture" }),
    signalWithTimeout: signal => ({ signal, clear() {} }),
    recordUsage: async () => {},
    fetchImpl: async () => {
      requests += 1;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          oneLinePositioning: "具身智能行业研究",
          keyConclusions: ["行业进入规模化阶段"]
        }) } }] })
      };
    }
  });
  const entry = { id: "industry_1", title: "具身智能", type: "行业", companyIntro: "正文" };

  const first = await createService().distillSearchDocument(entry, context);
  const restored = await createService().distillSearchDocument(entry, context);

  assert.equal(first.ok, true);
  assert.deepEqual(restored.artifact, first.artifact);
  assert.equal(requests, 1);
});
