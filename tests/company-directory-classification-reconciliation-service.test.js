"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getCompanyDirectoryClassificationSignature
} = require("../shared/company-investment-category-matcher.js");
const {
  createCompanyDirectoryClassificationReconciliationService
} = require("../company/company-directory-classification-reconciliation-service.js");

const taxonomy = [
  { level1: "企业服务", level2: ["SaaS"] },
  { level1: "其他", level2: ["未明确领域"] }
];

test("company directory classification reconciliation queues missing and stale classifications", async () => {
  const queued = [];
  const audits = [];
  const current = createCompany("current", "当前公司", "SaaS 服务");
  current.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(current),
    categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9 }]
  };
  const stale = createCompany("stale", "过期公司", "旧业务");
  stale.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(stale),
    categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9 }]
  };
  stale.summary = "已经变更的业务";
  const missing = createCompany("missing", "缺失公司", "企业软件服务");
  const service = createCompanyDirectoryClassificationReconciliationService({
    readCompanies: async () => [current, stale, missing],
    readTaxonomy: async () => taxonomy,
    enqueueClassification: async (payload) => {
      queued.push(payload);
      return { ok: true, queued: true };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-29T08:00:00.000Z"
  });

  const result = await service.reconcile();

  assert.equal(result.ok, true);
  assert.equal(result.targets, 2);
  assert.equal(result.queued, 2);
  assert.deepEqual(queued.map(({ entry }) => entry.id), ["stale", "missing"]);
  assert.deepEqual(queued.map(({ cycleKey }) => cycleKey), ["2026-07-29", "2026-07-29"]);
  assert.equal(audits[0].type, "company.directory_category_classification.reconciled");
  assert.equal(audits[0].detail.targets, 2);
});

test("company directory classification reconciliation skips duplicate jobs without starving later targets", async () => {
  const entries = Array.from({ length: 4 }, (_, index) => (
    createCompany(`company_${index + 1}`, `公司${index + 1}`, "待分类业务")
  ));
  const queued = [];
  const service = createCompanyDirectoryClassificationReconciliationService({
    readCompanies: async () => entries,
    readTaxonomy: async () => taxonomy,
    enqueueClassification: async ({ entry }) => {
      if (entry.id === "company_1") return { ok: true, duplicate: true, status: "queued" };
      queued.push(entry.id);
      return { ok: true, queued: true };
    },
    batchSize: 2
  });

  const result = await service.reconcile({ cycleKey: "cycle_1" });

  assert.equal(result.queued, 2);
  assert.equal(result.alreadyQueued, 1);
  assert.equal(result.scanned, 3);
  assert.equal(result.deferred, 1);
  assert.deepEqual(queued, ["company_2", "company_3"]);
});

test("company directory classification reconciliation reports checkpoint recovery separately and bounds writes", async () => {
  const entries = Array.from({ length: 3 }, (_, index) => (
    createCompany(`recovery_${index + 1}`, `恢复公司${index + 1}`, "待分类业务")
  ));
  const processed = [];
  const service = createCompanyDirectoryClassificationReconciliationService({
    readCompanies: async () => entries,
    readTaxonomy: async () => taxonomy,
    enqueueClassification: async ({ entry }) => {
      processed.push(entry.id);
      return { ok: true, status: "checkpoint_recovered" };
    },
    batchSize: 2
  });

  const result = await service.reconcile({ cycleKey: "recovery_cycle" });

  assert.equal(result.queued, 0);
  assert.equal(result.recovered, 2);
  assert.equal(result.exhausted, 0);
  assert.equal(result.deferred, 1);
  assert.deepEqual(processed, ["recovery_1", "recovery_2"]);
});

test("company directory classification reconciliation returns a failed Result when reads fail", async () => {
  const service = createCompanyDirectoryClassificationReconciliationService({
    readCompanies: async () => {
      throw new Error("database unavailable");
    },
    readTaxonomy: async () => taxonomy,
    enqueueClassification: async () => ({ ok: true })
  });

  const result = await service.reconcile();

  assert.equal(result.ok, false);
  assert.match(result.error, /database unavailable/);
});

function createCompany(id, title, summary) {
  return { id, title, summary, type: "公司" };
}
