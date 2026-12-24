"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyDirectoryClassificationService } = require("../us-company/directory-classification-service.js");

test("US directory classification requests a full taxonomy decision and persists evidence", async () => {
  let receivedContext = null;
  const service = createUsCompanyDirectoryClassificationService({
    now: () => "2026-07-14T00:00:00.000Z",
    classifyCompanyDirectory: async (company, taxonomy, context) => {
      receivedContext = context;
      return {
        method: "ai",
        model: "test-model",
        classifiedAt: "2026-07-14T00:00:00.000Z",
        sourceSignature: require("../shared/company-investment-category-matcher.js").getCompanyDirectoryClassificationSignature(company),
        taxonomySignature: require("../shared/company-investment-category-matcher.js").getCompanyDirectoryTaxonomySignature(taxonomy),
        categories: [{ level1: "航空航天与低空经济", level2: "商业航天", confidence: 0.98, reason: "主营火箭发射" }]
      };
    }
  });
  const classification = await service.classify({
    id: "blue_origin",
    title: "Blue Origin",
    summary: "可重复使用航天器公司"
  }, { evidenceSourceIds: ["source_1"] });

  assert.equal(receivedContext.candidateMode, "taxonomy");
  assert.equal(classification.version, 2);
  assert.equal(classification.categories[0].level1, "航空航天与低空经济");
  assert.deepEqual(classification.evidenceSourceIds, ["source_1"]);
});

test("US directory classification falls back to canonical unclassified state", async () => {
  const service = createUsCompanyDirectoryClassificationService({
    classifyCompanyDirectory: async () => ({
      method: "ai",
      categories: [{ level1: "一级市场", level2: "私募股权", confidence: 1 }]
    })
  });
  const classification = await service.classify({ id: "bad", title: "Bad Legacy" });

  assert.equal(classification.method, "unclassified");
  assert.equal(classification.categories[0].level1, "其他");
});

test("US directory classification keeps exactly one confirmed child category", async () => {
  const service = createUsCompanyDirectoryClassificationService({
    classifyCompanyDirectory: async (company, taxonomy) => ({
      method: "ai",
      sourceSignature: require("../shared/company-investment-category-matcher.js").getCompanyDirectoryClassificationSignature(company),
      taxonomySignature: require("../shared/company-investment-category-matcher.js").getCompanyDirectoryTaxonomySignature(taxonomy),
      categories: [
        { level1: "AI 与智能化", level2: "AI Infra", confidence: 0.95 },
        { level1: "企业服务", level2: "企业 AI", confidence: 0.9 }
      ]
    })
  });

  const classification = await service.classify({ title: "Acme", summary: "AI 基础设施" });
  assert.deepEqual(classification.categories.map(({ level1, level2 }) => ({ level1, level2 })), [
    { level1: "AI 与智能化", level2: "AI Infra" }
  ]);
});
