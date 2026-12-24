"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyInvestmentAnalysisLanguageRemediationService
} = require("../us-company/investment-analysis-language-remediation-service.js");

test("US investment analysis language remediation previews only recent affected companies", async () => {
  const service = createUsCompanyInvestmentAnalysisLanguageRemediationService({
    store: {
      readUsCompanyRecords: async () => [
        {
          id: "us_recent",
          title: "Recent",
          createdAt: "2026-08-10T00:00:00.000Z",
          sections: { 技术与产品壁垒: "公司自述性能更高。" }
        },
        {
          id: "us_old",
          title: "Old",
          createdAt: "2026-08-01T00:00:00.000Z",
          sections: { 技术与产品壁垒: "公司自述性能更高。" }
        }
      ]
    }
  });

  const result = await service.run({ since: "2026-08-08T16:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.mode, "dry-run");
  assert.equal(result.scanned, 1);
  assert.equal(result.matched, 1);
  assert.deepEqual(result.companies.map((company) => company.companyId), ["us_recent"]);
});

test("US investment analysis language remediation snapshots before isolated writes", async () => {
  const calls = [];
  const current = {
    id: "us_1",
    title: "Example",
    status: "已发布",
    createdAt: "2026-08-10T00:00:00.000Z",
    summary: "原摘要",
    sections: {
      核心业务: "原核心业务",
      竞争格局与差异化: "官网自述存在差异化。",
      技术与产品壁垒: "公司自述性能更高。"
    }
  };
  const service = createUsCompanyInvestmentAnalysisLanguageRemediationService({
    now: () => "2026-08-16T10:00:00.000Z",
    store: {
      readUsCompanyRecords: async () => [current],
      readUsCompanyById: async () => current,
      recordUsCompanyVersion: async ({ company, source }) => {
        calls.push(["version", company.summary, source]);
        return { ok: true, id: "version_2" };
      },
      upsertUsCompanyRecord: async (company) => {
        calls.push(["write", company]);
        return { ok: true };
      }
    }
  });

  const result = await service.run({
    since: "2026-08-08T16:00:00.000Z",
    execute: true,
    actor: "Codex"
  });

  assert.equal(result.ok, true);
  assert.equal(result.written, 1);
  assert.deepEqual(calls[0], ["version", "原摘要", "us_company_investment_analysis_language_normalization"]);
  assert.equal(calls[1][1].summary, "原摘要");
  assert.equal(calls[1][1].sections.核心业务, "原核心业务");
  assert.equal(calls[1][1].sections.竞争格局与差异化, "官网公开信息存在差异化。");
  assert.equal(calls[1][1].sections.技术与产品壁垒, "公开来源中的单方信息性能更高。");
});
