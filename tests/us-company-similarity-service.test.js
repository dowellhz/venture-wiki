"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanySimilarityService
} = require("../company-similarity/us-company-similarity-service.js");

function company(id, title, category, product) {
  return {
    id,
    title,
    directoryCategoryClassification: {
      categories: [{ level1: "AI 与智能化", level2: category }]
    },
    sections: {
      核心业务: product,
      产品与服务: `${product} 企业工作流 API`,
      商业模式: "企业订阅 API 按量付费"
    }
  };
}

test("US company similarity uses only the overseas corpus and returns two-sided citations", async () => {
  const companies = [
    company("us_1", "Alpha AI", "企业 AI", "智能代理自动化软件"),
    company("us_2", "Beta AI", "企业 AI", "智能代理自动化软件"),
    company("us_3", "Gamma Bio", "创新药", "小分子药物研发")
  ];
  const sources = {
    us_1: [{ id: "us_1:source_1", companyId: "us_1", title: "Alpha product", url: "https://alpha.example/product" }],
    us_2: [{ id: "us_2:source_1", companyId: "us_2", title: "Beta product", url: "https://beta.example/product" }],
    us_3: [{ id: "us_3:source_1", companyId: "us_3", title: "Gamma pipeline", url: "https://gamma.example/pipeline" }]
  };
  let bulkReads = 0;
  const service = createUsCompanySimilarityService({
    postgresWikiStore: {
      readUsCompanyRecords: async () => companies,
      readUsCompanySources: async (id) => sources[id] || [],
      readUsCompanySourcesByCompanyIds: async (ids) => {
        bulkReads += 1;
        return ids.flatMap((id) => sources[id] || []);
      }
    }
  });

  const result = await service.findSimilarCompanies("us_1", { limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(result.refType, "us_company");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].company.id, "us_2");
  assert.equal(result.items[0].company.refType, "us_company");
  assert.equal(result.items[0].evidence.referenceIds.length, 2);
  assert.deepEqual(result.references.map((item) => item.companyId).sort(), ["us_1", "us_2"]);
  assert.equal(bulkReads, 1);
});

test("US company similarity hides matches without evidence from both companies", async () => {
  const companies = [
    company("us_1", "Alpha AI", "企业 AI", "智能代理自动化软件"),
    company("us_2", "Beta AI", "企业 AI", "智能代理自动化软件")
  ];
  const service = createUsCompanySimilarityService({
    postgresWikiStore: {
      readUsCompanyRecords: async () => companies,
      readUsCompanySources: async (id) => id === "us_1"
        ? [{ id: "source_1", companyId: "us_1", url: "https://alpha.example/product" }]
        : []
    }
  });

  const result = await service.findSimilarCompanies("us_1");

  assert.equal(result.recommendationStatus, "no_matches");
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.references, []);
});

test("US company similarity caches ranked evidence until its corpus version changes", async () => {
  let version = "v1";
  let companyReads = 0;
  let sourceReads = 0;
  const companies = [
    company("us_1", "Alpha AI", "企业 AI", "智能代理自动化软件"),
    company("us_2", "Beta AI", "企业 AI", "智能代理自动化软件")
  ];
  const service = createUsCompanySimilarityService({
    postgresWikiStore: {
      readUsCompanySimilarityCorpusVersion: async () => version,
      readUsCompanyRecords: async (options) => {
        assert.deepEqual(options, { similarityOnly: true });
        companyReads += 1;
        return companies;
      },
      readUsCompanySources: async () => [],
      readUsCompanySourcesByCompanyIds: async (ids) => {
        sourceReads += 1;
        return ids.map((id) => ({
          id: `${id}:source_1`,
          companyId: id,
          url: `https://${id}.example/product`
        }));
      }
    }
  });

  const first = await service.findSimilarCompanies("us_1");
  const second = await service.findSimilarCompanies("us_1");
  version = "v2";
  const third = await service.findSimilarCompanies("us_1");

  assert.equal(first.cache.status, "miss");
  assert.equal(second.cache.status, "hit");
  assert.equal(third.cache.status, "miss");
  assert.equal(companyReads, 2);
  assert.equal(sourceReads, 2);
});
