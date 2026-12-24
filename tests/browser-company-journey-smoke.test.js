"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("browser company journey smoke parses options", async () => {
  const { readOptions } = await import("../scripts/smoke-browser-company-journey.mjs");

  const options = readOptions([
    "--url", "http://example.test/",
    "--entry", "entry_company",
    "--journey", "directory",
    "--min-financial-tables", "2",
    "--allow-search-fallback", "0",
    "--limit", "5"
  ], {
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.entryId, "entry_company");
  assert.equal(options.journey, "directory");
  assert.equal(options.minFinancialTables, 2);
  assert.equal(options.allowSearchFallback, false);
  assert.equal(options.expectedClickedVia, "company-list");
  assert.equal(options.candidateLimit, 5);
  assert.equal(options.username, "admin");
  assert.equal(options.password, "secret");
});

test("browser company journey smoke accepts a clicked hydrated company detail", async () => {
  const { evaluateBrowserCompanyJourneySnapshot } = await import("../scripts/smoke-browser-company-journey.mjs");

  const result = evaluateBrowserCompanyJourneySnapshot({
    loginCompleted: true,
    companyDirectoryVisited: true,
    clickedEntryId: "entry_company",
    clickedVia: "company-list",
    detailFound: true,
    headings: ["公司介绍", "投资领域", "本轮融资", "融资历史", "财务与经营数据", "风险与问题", "观点"],
    leadText: "公司简介 测试公司是企业知识库服务商。 CEO 为张三。 创始团队来自企业软件行业。 核心业务为知识库。 商业模式为订阅收费。",
    pageText: "测试公司 公司介绍 公司简介 测试公司是企业知识库服务商。 CEO 为张三。 创始团队来自企业软件行业。 核心业务为知识库。 商业模式为订阅收费。 投资领域 本轮融资 融资历史 财务与经营数据 风险与问题 观点",
    loading: false,
    backendDisconnected: false,
    financialTableCount: 1
  }, fullCompanyEntry(), { minFinancialTables: 1 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("browser company journey smoke rejects non-journey detail snapshots", async () => {
  const { evaluateBrowserCompanyJourneySnapshot } = await import("../scripts/smoke-browser-company-journey.mjs");

  const result = evaluateBrowserCompanyJourneySnapshot({
    loginCompleted: false,
    companyDirectoryVisited: false,
    clickedEntryId: "",
    detailFound: true,
    headings: ["公司介绍"],
    leadText: "公司简介",
    pageText: "正在加载详情",
    loading: true,
    backendDisconnected: false,
    financialTableCount: 0
  }, fullCompanyEntry(), { minFinancialTables: 1 });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /login flow/.test(failure)));
  assert.ok(result.failures.some((failure) => /company directory/.test(failure)));
  assert.ok(result.failures.some((failure) => /no company row/.test(failure)));
  assert.ok(result.failures.some((failure) => /financial table count/.test(failure)));
});

test("browser company journey smoke enforces global search mode", async () => {
  const { readOptions, evaluateBrowserCompanyJourneySnapshot } = await import("../scripts/smoke-browser-company-journey.mjs");

  const options = readOptions(["--journey", "global-search"], {
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });
  const result = evaluateBrowserCompanyJourneySnapshot({
    loginCompleted: true,
    companyDirectoryVisited: false,
    clickedEntryId: "entry_company",
    clickedVia: "company-list",
    detailFound: true,
    headings: ["公司介绍", "财务与经营数据", "投资领域", "本轮融资", "融资历史", "风险与问题", "观点"],
    leadText: "公司简介 测试公司是企业知识库服务商。 CEO 为张三。 创始团队来自企业软件行业。 核心业务为知识库。 商业模式为订阅收费。",
    pageText: "测试公司 公司介绍 公司简介 测试公司是企业知识库服务商。 CEO 为张三。 创始团队来自企业软件行业。 核心业务为知识库。 商业模式为订阅收费。 投资领域 本轮融资 融资历史 财务与经营数据 风险与问题 观点",
    loading: false,
    backendDisconnected: false,
    financialTableCount: 1
  }, fullCompanyEntry(), options);

  assert.equal(options.requireCompanyDirectory, false);
  assert.equal(options.expectedClickedVia, "global-search");
  assert.equal(options.entryId, "");
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /expected global-search click/.test(failure)));
  assert.equal(result.failures.some((failure) => /company directory was not visited/.test(failure)), false);
});

function fullCompanyEntry() {
  return {
    id: "entry_company",
    title: "测试公司",
    type: "公司",
    companyIntro: [
      "1. 公司简介",
      "测试公司是企业知识库服务商。",
      "",
      "4. CEO",
      "CEO 为张三。",
      "",
      "5. 创始团队",
      "创始团队来自企业软件行业。",
      "",
      "6. 核心业务",
      "核心业务为知识库。",
      "",
      "7. 商业模式",
      "按 SaaS 订阅收费。"
    ].join("\n"),
    sections: {
      投资领域: "企业服务 / AI",
      本轮融资: "2026 年完成 A 轮融资。",
      融资历史: "历史融资包括种子轮和 A 轮。",
      财务与经营数据: "客户数超过 100 家。",
      风险与问题: "竞争较激烈。",
      观点: "适合关注知识管理赛道。"
    }
  };
}
