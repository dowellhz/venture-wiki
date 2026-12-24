"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createEntryVersionApiServiceWithDirectoryUpdates
} = require("../routes/entry-version-api-service-factory.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const { adaptEntryVersionTestStore } = require("./helpers/entry-version-api-test-service.js");

test("entry version API factory wires directory classification into company edits", async () => {
  const taxonomy = [
    { level1: "医疗健康", level2: ["创新药"] },
    { level1: "消费与零售", level2: ["宠物"] }
  ];
  let entry = {
    id: "company_1",
    title: "无尽方舟",
    type: "公司",
    status: "已发布",
    summary: "旧摘要",
    sections: {
      投资领域: "医疗健康：创新药",
      核心业务: "宠物药验证与人用延寿创新药管线"
    }
  };
  const service = createEntryVersionApiServiceWithDirectoryUpdates({
    modelAnalysisService: {
      classifyCompanyDirectory: async (target, allowedTaxonomy) => normalizeCompanyDirectoryClassification({
        method: "ai",
        categories: [{ level1: "医疗健康", level2: "创新药", confidence: 0.95 }]
      }, target, allowedTaxonomy, { refreshSignatures: true })
    },
    postgresWikiStore: adaptEntryVersionTestStore({
      readCompanyDirectoryTaxonomy: async () => taxonomy,
      readEntryById: async () => structuredClone(entry),
      writeEntryRecord: async (next) => {
        entry = structuredClone(next);
        return { ok: true };
      }
    })
  });

  const result = await service.updateEntry({
    entryId: entry.id,
    patch: { summary: "聚焦抗衰老创新药研发" }
  });

  assert.equal(result.ok, true);
  assert.equal(entry.directoryCategoryClassification.categories[0].level2, "创新药");
});
