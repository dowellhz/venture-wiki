"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createCompanyDirectoryUpdateService,
  hasDirectoryEvidencePatch
} = require("../entry/company-directory-update-service.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

const taxonomy = [
  { level1: "医疗健康", level2: ["创新药"] },
  { level1: "消费与零售", level2: ["宠物"] }
];

function company() {
  return {
    id: "company_1",
    title: "无尽方舟",
    type: "公司",
    summary: "聚焦抗衰老创新药研发",
    sections: {
      投资领域: "医疗健康：创新药",
      核心业务: "从宠物药切入验证，最终推进人用延寿创新药管线"
    }
  };
}

test("company directory update reclassifies ambiguous business edits before persistence", async () => {
  const entry = company();
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "医疗健康", level2: "创新药", confidence: 0.95 }]
  }, entry, taxonomy, { refreshSignatures: true });
  const service = createCompanyDirectoryUpdateService({
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: async () => classification
  });

  const result = await service.refreshAfterPatch({
    entry,
    patch: { summary: "新的抗衰老药物简介" },
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(entry.directoryCategoryClassification.categories[0].level2, "创新药");
  assert.equal(entry.sections.投资领域, "医疗健康 / 创新药");
});

test("company directory update blocks ambiguous writes when classification fails", async () => {
  const service = createCompanyDirectoryUpdateService({
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: async () => null
  });

  const result = await service.refreshAfterPatch({
    entry: company(),
    patch: { summary: "新的抗衰老药物简介" }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /取消保存/);
});

test("company directory update ignores financing-only edits", () => {
  assert.equal(hasDirectoryEvidencePatch({ fundingEvents: [] }), false);
  assert.equal(hasDirectoryEvidencePatch({ summary: "新摘要" }), true);
});

test("company directory update keeps disposable Smoke fixtures out of formal classification", async () => {
  let calls = 0;
  const service = createCompanyDirectoryUpdateService({
    classifyCompanyDirectory: async () => {
      calls += 1;
      return null;
    }
  });
  const result = await service.refreshAfterPatch({
    entry: {
      id: "entry_smoke_directory",
      title: "Smoke Fixture directory",
      type: "公司",
      status: "已发布",
      tags: ["公司", "smoke-fixture"]
    },
    patch: { summary: "updated" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
});

test("company directory update reclassifies even when deterministic matching finds one category", async () => {
  const entry = {
    id: "company_2",
    title: "单赛道公司",
    type: "公司",
    summary: "主营创新药研发",
    sections: { 投资领域: "医疗健康：创新药" }
  };
  let calls = 0;
  const service = createCompanyDirectoryUpdateService({
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: async (target) => {
      calls += 1;
      return normalizeCompanyDirectoryClassification({
        method: "ai",
        categories: [{ level1: "医疗健康", level2: "创新药", confidence: 0.96 }]
      }, target, taxonomy, { refreshSignatures: true });
    }
  });

  const result = await service.refreshAfterPatch({ entry, patch: { summary: entry.summary } });

  assert.equal(result.ok, true);
  assert.equal(calls, 1);
  assert.equal(entry.sections.投资领域, "医疗健康 / 创新药");
});
