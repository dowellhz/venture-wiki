"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applySimilarityFeedback,
  createCompanySimilarityQueryService
} = require("../company-similarity/company-similarity-query-service.js");

function createCache(corpus) {
  return {
    run: async (key, compute) => ({
      value: await compute(corpus),
      cache: { status: "miss", key }
    }),
    stats: () => ({ results: { size: 0 } })
  };
}

test("shared company similarity query service owns validation and response shape", async () => {
  const service = createCompanySimilarityQueryService({
    cache: createCache([]),
    idField: "companyId",
    method: "shared_similarity_v1",
    refType: "us_company",
    repositoryAvailable: () => false,
    repositoryUnavailableMessage: "repository unavailable"
  });

  const missingId = await service.findSimilarCompanies("");
  assert.equal(missingId.ok, false);
  assert.equal(missingId.error, "companyId is required");
  assert.equal((await service.findSimilarCompanies("us_1")).error, "repository unavailable");
});

test("shared company similarity query service applies ranking and domain enrichment hooks", async () => {
  const corpus = [{
    id: "company_1",
    title: "目标公司",
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业 API 与会员订阅" },
    companyIntroData: { basicInfo: { 公司阶段: "成长期" } }
  }, {
    id: "company_2",
    title: "同行公司",
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业 API 与会员订阅" },
    companyIntroData: { basicInfo: { 公司阶段: "成长期" } }
  }, ...Array.from({ length: 5 }, (_, index) => ({
    id: `unrelated_${index}`,
    title: `非相关公司 ${index}`,
    directoryCategories: [{ level1: "医疗健康", level2: "创新药" }],
    sections: { 核心业务: `小分子药物研发靶点 ${index}`, 商业模式: "药品授权" },
    companyIntroData: { basicInfo: { 公司阶段: "临床阶段" } }
  }))];
  const service = createCompanySimilarityQueryService({
    cache: createCache(corpus),
    method: "shared_similarity_v1",
    enrichRankedItems: async ({ ranked }) => ({
      references: [{ id: "source_1" }],
      items: ranked.map((item) => ({ ...item, verified: true }))
    })
  });

  const result = await service.findSimilarCompanies("company_1");

  assert.equal(result.ok, true);
  assert.equal(result.method, "shared_similarity_v1");
  assert.equal(result.recommendationStatus, "ready");
  assert.equal(result.items[0].company.id, "company_2");
  assert.equal(result.items[0].verified, true);
  assert.deepEqual(result.references, [{ id: "source_1" }]);
  assert.equal(result.cache.status, "miss");
});

test("human similarity feedback can include a missed peer and exclude a false positive", async () => {
  const corpus = [{
    id: "company_1",
    title: "目标公司",
    directoryCategories: [{ level1: "AI", level2: "视频生成" }],
    sections: { 核心业务: "视频生成模型工具", 商业模式: "企业 API 订阅服务" }
  }, {
    id: "company_2",
    title: "算法漏掉的同行",
    directoryCategories: [{ level1: "创意工具", level2: "视频创作" }],
    sections: { 核心业务: "影视内容创作套件", 商业模式: "会员制" }
  }, {
    id: "company_3",
    title: "算法命中的误报",
    directoryCategories: [{ level1: "AI", level2: "视频生成" }],
    sections: { 核心业务: "视频生成模型工具", 商业模式: "企业 API 订阅服务" }
  }];
  const service = createCompanySimilarityQueryService({
    cache: createCache(corpus),
    method: "feedback_similarity_v1",
    rankingLimit: () => 20,
    feedbackService: {
      listFeedback: async () => [{
        candidateId: "company_2",
        decision: "same_lane",
        updatedAt: "2026-07-18T00:00:00.000Z"
      }, {
        candidateId: "company_3",
        decision: "not_same_lane",
        updatedAt: "2026-07-18T00:00:01.000Z"
      }]
    }
  });

  const result = await service.findSimilarCompanies("company_1");

  assert.deepEqual(result.items.map((item) => item.company.id), ["company_2"]);
  assert.equal(result.items[0].matchPercent, 85);
  assert.equal(result.items[0].feedback.decision, "same_lane");
});

test("feedback merge preserves explicit competitor priority over ordinary text similarity", () => {
  const ranked = [{
    company: { id: "ordinary", title: "普通文本相似公司" },
    competition: { explicit: false, strength: 0 },
    matchPercent: 100,
    score: 1
  }, {
    company: { id: "competitor", title: "明确竞品" },
    competition: { explicit: true, strength: 0.8 },
    matchPercent: 75,
    score: 0.5
  }];

  const merged = applySimilarityFeedback({ ranked });

  assert.deepEqual(merged.map((item) => item.company.id), ["competitor", "ordinary"]);
});
