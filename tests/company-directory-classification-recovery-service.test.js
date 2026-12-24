"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCorroboratedClassificationRecovery
} = require("../company/company-directory-classification-recovery-service.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");

const taxonomy = [{
  level1: "AI 与智能化",
  level2: ["大模型", "AI 应用"]
}];

function buildEntry(overrides = {}) {
  return {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    summary: "Acme 是一家大模型公司。",
    sections: {
      投资领域: "AI 与智能化 / 大模型",
      核心业务: "提供基础模型。"
    },
    companyIntroData: {
      basicInfo: { 投资领域: "AI 与智能化 / 大模型" }
    },
    directoryCategoryClassification: {
      version: 2,
      method: "ai",
      model: "classifier",
      classifiedAt: "2026-07-01T00:00:00.000Z",
      sourceSignature: "v2_stale",
      taxonomySignature: "v1_stale",
      evidenceSourceIds: ["src_1"],
      categories: [{
        level1: "AI 与智能化",
        level2: "大模型",
        confidence: 0.95,
        reason: "主营业务为基础模型"
      }],
      rejected: []
    },
    ...overrides
  };
}

test("recovers a stale AI classification only when the synced investment field corroborates it", () => {
  const entry = buildEntry();
  const result = buildCorroboratedClassificationRecovery(entry, taxonomy);
  assert.equal(result.changed, true);
  assert.equal(
    result.classification.sourceSignature,
    getCompanyDirectoryClassificationSignature(entry)
  );
  assert.equal(
    result.classification.taxonomySignature,
    getCompanyDirectoryTaxonomySignature(taxonomy)
  );
  assert.deepEqual(result.classification.categories.map(({ level1, level2 }) => ({ level1, level2 })), [{
    level1: "AI 与智能化",
    level2: "大模型"
  }]);
});

test("does not refresh stale classifications from unrelated or missing investment fields", () => {
  assert.equal(buildCorroboratedClassificationRecovery(buildEntry({
    sections: { 投资领域: "AI 与智能化 / AI 应用" },
    companyIntroData: {}
  }), taxonomy), null);
  assert.equal(buildCorroboratedClassificationRecovery(buildEntry({
    sections: {},
    companyIntroData: {}
  }), taxonomy), null);
});

test("does not rewrite a current classification", () => {
  const entry = buildEntry();
  entry.directoryCategoryClassification = {
    ...entry.directoryCategoryClassification,
    sourceSignature: getCompanyDirectoryClassificationSignature(entry),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy)
  };
  assert.equal(buildCorroboratedClassificationRecovery(entry, taxonomy), null);
});
