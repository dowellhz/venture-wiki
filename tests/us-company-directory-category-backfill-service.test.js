"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyDirectoryCategoryBackfillService } = require("../us-company/directory-category-backfill-service.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");
const {
  buildUnclassifiedCompanyDirectoryClassification,
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");

test("US directory category backfill supports dry-run without writes", async () => {
  const writes = [];
  const companies = [{ id: "blue_origin", title: "Blue Origin", summary: "可重复使用航天器公司", sections: { 投资领域: "一级市场" } }];
  const service = createUsCompanyDirectoryCategoryBackfillService({
    store: {
      readUsCompanyRecords: async () => companies,
      upsertUsCompanyRecord: async (company) => (writes.push(company), { ok: true })
    },
    classifyCompanyDirectory: buildClassifier("航空航天与低空经济", "商业航天")
  });
  const result = await service.run({ apply: false });

  assert.equal(result.ok, true);
  assert.equal(result.classified, 1);
  assert.equal(result.results[0].previous, "一级市场");
  assert.equal(result.results[0].level1, "航空航天与低空经济");
  assert.equal(writes.length, 0);
});

test("US directory category backfill applies audited canonical classifications", async () => {
  const writes = [];
  const audits = [];
  const versions = [];
  const companies = [{ id: "positron", title: "Positron", summary: "AI 推理硬件公司" }];
  const service = createUsCompanyDirectoryCategoryBackfillService({
    store: {
      readUsCompanyRecords: async () => companies,
      recordUsCompanyVersion: async (payload) => (versions.push(payload), { ok: true, id: "version-1" }),
      upsertUsCompanyRecord: async (company) => (writes.push(company), { ok: true })
    },
    classifyCompanyDirectory: buildClassifier("半导体与硬件", "AI 芯片"),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const result = await service.run({ apply: true });

  assert.equal(result.applied, 1);
  assert.equal(writes[0].directoryCategoryClassification.categories[0].level1, "半导体与硬件");
  assert.equal(versions[0].company, companies[0]);
  assert.equal(result.results[0].versionId, "version-1");
  assert.equal(audits[0].type, "us_company.directory_category_classification.backfilled");
});

test("US directory category backfill reclassifies only unresolved companies with reversible writes", async () => {
  const writes = [];
  const versions = [];
  const unresolved = {
    id: "ode",
    title: "Ode with Anthropic",
    summary: "Enterprise AI services company"
  };
  unresolved.directoryCategoryClassification = buildUnclassifiedCompanyDirectoryClassification(
    unresolved,
    investmentFieldTaxonomy
  );
  const classified = {
    id: "positron",
    title: "Positron",
    summary: "AI inference chips"
  };
  classified.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "半导体与硬件", level2: "AI 芯片" }]
  }, classified, investmentFieldTaxonomy, { refreshSignatures: true });
  classified.summary = "AI inference chips with updated source material";
  const service = createUsCompanyDirectoryCategoryBackfillService({
    store: {
      readUsCompanyRecords: async () => [unresolved, classified],
      recordUsCompanyVersion: async ({ company }) => (
        versions.push(company.id),
        { ok: true, id: `${company.id}-version` }
      ),
      upsertUsCompanyRecord: async (company) => (writes.push(company), { ok: true })
    },
    classifyCompanyDirectory: buildClassifier("企业服务", "企业 AI")
  });

  const result = await service.run({ apply: true, unclassifiedOnly: true });

  assert.equal(result.scanned, 1);
  assert.equal(result.applied, 1);
  assert.deepEqual(versions, ["ode"]);
  assert.equal(writes[0].directoryCategoryClassification.categories[0].level2, "企业 AI");
});

test("US directory category backfill refuses irreversible classification writes", async () => {
  const writes = [];
  const service = createUsCompanyDirectoryCategoryBackfillService({
    store: {
      readUsCompanyRecords: async () => [{ id: "ode", title: "Ode" }],
      upsertUsCompanyRecord: async (company) => (writes.push(company), { ok: true })
    },
    classifyCompanyDirectory: buildClassifier("企业服务", "企业 AI")
  });

  const result = await service.run({ apply: true });

  assert.equal(result.failed, 1);
  assert.equal(result.applied, 0);
  assert.equal(writes.length, 0);
});

function buildClassifier(level1, level2) {
  return async (company, taxonomy) => ({
    method: "ai",
    model: "test-model",
    classifiedAt: "2026-07-14T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    categories: [{ level1, level2, confidence: 0.97, reason: "主营业务证据" }]
  });
}
