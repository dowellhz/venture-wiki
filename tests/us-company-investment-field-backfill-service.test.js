"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applyInvestmentFieldBackfill,
  buildInvestmentFieldBackfill,
  createUsCompanyInvestmentFieldBackfillService
} = require("../us-company/investment-field-backfill-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

const classifiedCompanyBase = {
  id: "us_1",
  title: "Acme",
  summary: "主营 AI 基础设施",
  updatedAt: "2026-07-01T00:00:00.000Z",
  sections: {}
};
const classifiedCompany = withClassification(classifiedCompanyBase, "AI 与智能化", "AI Infra");

test("US investment field backfill plans missing and mismatched classified companies", () => {
  assert.deepEqual(buildInvestmentFieldBackfill(classifiedCompany), {
    id: "us_1",
    title: "Acme",
    previousInvestmentField: "",
    investmentField: "AI 与智能化 / AI Infra"
  });
  assert.equal(buildInvestmentFieldBackfill({
    ...classifiedCompany,
    sections: { 投资领域: "企业软件" }
  }).previousInvestmentField, "企业软件");
  const synchronized = applyInvestmentFieldBackfill(classifiedCompany, "AI 与智能化 / AI Infra");
  assert.equal(buildInvestmentFieldBackfill(synchronized), null);
  assert.equal(buildInvestmentFieldBackfill({ id: "us_2", sections: {} }), null);
});

test("US investment field backfill updates section and structured basic info", () => {
  const result = applyInvestmentFieldBackfill(classifiedCompany, "AI 与智能化 / AI Infra");
  assert.equal(result.sections.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(result.companyIntroData.basicInfo.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(result.companyIntroData.basicInfo.所属行业, "AI 与智能化 / AI Infra");
  assert.equal(result.updatedAt, classifiedCompany.updatedAt);
});

test("US investment field backfill service supports dry-run and versioned execution", async () => {
  const writes = [];
  const store = {
    readUsCompanyRecords: async () => [classifiedCompany, { id: "us_2", sections: { 投资领域: "机器人" } }],
    upsertUsCompanyRecord: async (company) => {
      writes.push(["company", company]);
      return { ok: true };
    },
    recordUsCompanyVersion: async (version) => {
      writes.push(["version", version]);
      return { ok: true, id: "us_1:version_before_backfill" };
    }
  };
  const service = createUsCompanyInvestmentFieldBackfillService({ store, now: () => "2026-07-16T00:00:00.000Z" });

  const preview = await service.run();
  assert.equal(preview.ok, true);
  assert.equal(preview.changed, 1);
  assert.equal(writes.length, 0);

  const executed = await service.run({ execute: true });
  assert.equal(executed.ok, true);
  assert.equal(executed.changed, 1);
  assert.equal(writes[0][0], "version");
  assert.equal(writes[0][1].company.sections.投资领域, undefined);
  assert.equal(writes[0][1].source, "us_company_investment_field_backfill");
  assert.equal(writes[1][0], "company");
  assert.equal(writes[1][1].sections.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(executed.candidates[0].versionId, "us_1:version_before_backfill");
});

test("US investment field backfill refuses irreversible execution", async () => {
  const service = createUsCompanyInvestmentFieldBackfillService({
    store: {
      readUsCompanyRecords: async () => [classifiedCompany],
      upsertUsCompanyRecord: async () => ({ ok: true })
    }
  });

  const result = await service.run({ execute: true });

  assert.equal(result.ok, false);
  assert.match(result.error, /version writer required/);
});

function withClassification(company, level1, level2) {
  return {
    ...company,
    directoryCategoryClassification: normalizeCompanyDirectoryClassification({
      method: "manual",
      categories: [{ level1, level2, confidence: 1 }]
    }, company, investmentFieldTaxonomy, { refreshSignatures: true })
  };
}
