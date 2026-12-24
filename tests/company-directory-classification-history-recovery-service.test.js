"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyDirectoryClassificationHistoryRecoveryService
} = require("../company/company-directory-classification-history-recovery-service.js");

test("directory classification recovery restores an AI classification from history and rebuilds projection", async () => {
  const taxonomy = [{ level1: "AI 与智能化", level2: ["AI 基础设施"] }];
  const entry = {
    id: "company_1",
    type: "公司",
    title: "光年探索",
    entryRevision: 5,
    sections: { 公司简介: "模型基础设施" }
  };
  const applied = [];
  let rebuilt = 0;
  const service = createCompanyDirectoryClassificationHistoryRecoveryService({
    readEntriesByNames: async () => [entry],
    listEntryVersions: async () => ({ versions: [{ id: "version_2", versionNo: 2 }] }),
    getEntryVersion: async () => ({
      snapshot: {
        directoryCategoryClassification: {
          method: "ai",
          model: "test-model",
          categories: [{ level1: "AI 与智能化", level2: "AI 基础设施", confidence: 0.95 }]
        }
      }
    }),
    readTaxonomy: async () => taxonomy,
    applyClassification: async (payload) => {
      applied.push(payload);
      return { ok: true, versionId: "backup_3" };
    },
    rebuildDirectoryCategories: async () => { rebuilt += 1; }
  });

  const result = await service.recover({ companyNames: ["光年探索"] });

  assert.equal(result.ok, true);
  assert.equal(result.restored, 1);
  assert.equal(applied[0].classification.method, "ai");
  assert.equal(applied[0].investmentField, "AI 与智能化 / AI 基础设施");
  assert.equal(applied[0].expectedRevision, 5);
  assert.equal(applied[0].auditType, "company.directory_category_classification.history_restored");
  assert.equal(result.results[0].rollbackVersionId, "backup_3");
  assert.equal(rebuilt, 1);
});
