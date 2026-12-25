const assert = require("node:assert/strict");
const test = require("node:test");
const { createCompanySimilarityService } = require("../company-similarity/company-similarity-service.js");

test("company similarity service returns dynamic recommendations", async () => {
  const entries = [{
    id: "company_1",
    title: "目标公司",
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业 API 与会员订阅" },
    companyIntroData: { basicInfo: { 公司阶段: "成长期" } }
  }, {
    id: "company_2",
    title: "相似公司",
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
  const service = createCompanySimilarityService({
    postgresWikiStore: { readCompanySimilarityEntries: async () => entries }
  });

  const result = await service.findSimilarCompanies("company_1");

  assert.equal(result.ok, true);
  assert.equal(result.dynamic, true);
  assert.equal(result.recommendationStatus, "ready");
  assert.equal(result.items[0].company.id, "company_2");
  assert.equal(result.items[0].matchPercent, 65);
});

test("company similarity service reports insufficient structured data separately", async () => {
  const service = createCompanySimilarityService({
    postgresWikiStore: {
      readCompanySimilarityEntries: async () => [{
        id: "company_1",
        title: "资料不足公司",
        directoryCategories: [],
        sections: { 核心业务: "工具" }
      }]
    }
  });

  const result = await service.findSimilarCompanies("company_1");

  assert.equal(result.ok, true);
  assert.equal(result.recommendationStatus, "insufficient_data");
  assert.deepEqual(result.items, []);
  assert.ok(result.missingFields.includes("行业分类"));
});

test("company similarity service returns only calibrated matches at or above sixty percent", async () => {
  const entries = [{
    id: "company_1",
    title: "目标公司",
    directoryCategories: [{ level1: "AI 与智能化", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业订阅" }
  }, {
    id: "company_2",
    title: "低分同行",
    directoryCategories: [{ level1: "AI 与智能化", level2: "AI 应用" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业订阅" }
  }];
  const service = createCompanySimilarityService({
    postgresWikiStore: { readCompanySimilarityEntries: async () => entries }
  });

  const result = await service.findSimilarCompanies("company_1");

  assert.equal(result.recommendationStatus, "no_matches");
  assert.deepEqual(result.items, []);
});

test("company similarity treats pet medicine as an entry route when structured field says innovative drugs", async () => {
  const entries = [{
    id: "longevity",
    title: "无尽方舟",
    directoryCategories: [
      { level1: "消费与零售", level2: "宠物" },
      { level1: "医疗健康", level2: "创新药" }
    ],
    sections: {
      投资领域: "医疗健康：创新药",
      核心业务: "跨物种单细胞多组学与抗衰老药物管线，先从宠物药切入验证",
      商业模式: "创新药管线授权"
    }
  }, {
    id: "pet_robot",
    title: "宠物机器人公司",
    directoryCategories: [
      { level1: "消费与零售", level2: "宠物" },
      { level1: "AI 与智能化", level2: "具身智能" }
    ],
    sections: {
      投资领域: "消费与零售：宠物",
      核心业务: "宠物陪伴机器人与行为学习",
      商业模式: "硬件销售"
    }
  }, {
    id: "drug_company",
    title: "抗衰老创新药公司",
    directoryCategories: [{ level1: "医疗健康", level2: "创新药" }],
    sections: {
      投资领域: "医疗健康：创新药",
      核心业务: "跨物种单细胞多组学与抗衰老药物管线",
      商业模式: "创新药管线授权"
    }
  }];
  const service = createCompanySimilarityService({
    postgresWikiStore: { readCompanySimilarityEntries: async () => entries }
  });

  const result = await service.findSimilarCompanies("longevity", { limit: 5 });

  assert.equal(result.recommendationStatus, "ready");
  assert.deepEqual(result.items.map((item) => item.company.id), ["drug_company"]);
});

test("company similarity service caches by corpus version and exposes cache status", async () => {
  let version = "v1";
  let corpusReads = 0;
  const entries = [{
    id: "company_1",
    title: "目标公司",
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业订阅 API" }
  }, {
    id: "company_2",
    title: "同行公司",
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    sections: { 核心业务: "视频生成模型", 商业模式: "企业订阅 API" }
  }];
  const service = createCompanySimilarityService({
    postgresWikiStore: {
      readCompanySimilarityCorpusVersion: async () => version,
      readCompanySimilarityEntries: async (options) => {
        assert.deepEqual(options, { similarityOnly: true });
        corpusReads += 1;
        return entries;
      }
    }
  });

  const first = await service.findSimilarCompanies("company_1");
  const second = await service.findSimilarCompanies("company_1");
  version = "v2";
  const third = await service.findSimilarCompanies("company_1");

  assert.equal(first.cache.status, "miss");
  assert.equal(second.cache.status, "hit");
  assert.equal(third.cache.status, "miss");
  assert.equal(third.cache.corpusVersion, "v2");
  assert.equal(corpusReads, 2);
  assert.equal(service.cacheStats().results.hits, 1);
});
