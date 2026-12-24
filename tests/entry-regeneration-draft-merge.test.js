"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mergeSupplementedRegenerationDraftData, mergeCompanyIntroData, mergeFieldEvidence
} = require("../entry/entry-regeneration-draft-merge.js");

test("regeneration draft merge handles empty and one-sided company intro data", () => {
  assert.deepEqual(mergeCompanyIntroData(), {});
  assert.deepEqual(mergeCompanyIntroData({}, { basicInfo: { CEO: "Alice" } }), { basicInfo: { CEO: "Alice" } });
  assert.deepEqual(mergeCompanyIntroData({ basicInfo: { CEO: "Alice" } }, {}), { basicInfo: { CEO: "Alice" } });
  assert.deepEqual(mergeCompanyIntroData(null, null), {});
});

test("regeneration draft merge accepts only meaningful incoming intro containers", () => {
  assert.deepEqual(mergeCompanyIntroData({
    basicInfo: { CEO: "Alice" }, aliases: ["A"], overview: "old", stable: "keep"
  }, {
    basicInfo: {}, aliases: [], overview: " ", stable: "new", financing: { rounds: [{}] }, tags: ["AI"]
  }), {
    basicInfo: { CEO: "Alice" }, aliases: ["A"], overview: "old", stable: "new",
    financing: { rounds: [{}] }, tags: ["AI"]
  });
});

test("regeneration draft field evidence dedupes by field and lets incoming win", () => {
  assert.deepEqual(mergeFieldEvidence(null, null), []);
  assert.deepEqual(mergeFieldEvidence([
    { field: "CEO", value: "old" },
    { section: "融资历史", value: "round" },
    { fieldKey: "sections.产品与服务", fieldLabel: "产品与服务", value: "old product" },
    {},
    { field: " " }
  ], [
    { field: "CEO", value: "new" },
    { section: "风险", value: "risk" },
    { fieldKey: "sections.产品与服务", fieldLabel: "产品与服务", value: "new product" },
    { fieldLabel: "公司名称", value: "Acme" }
  ]), [
    { field: "CEO", value: "new" },
    { section: "融资历史", value: "round" },
    { fieldKey: "sections.产品与服务", fieldLabel: "产品与服务", value: "new product" },
    { section: "风险", value: "risk" },
    { fieldLabel: "公司名称", value: "Acme" }
  ]);
});

test("regeneration draft merge protects stronger text while accepting new sections and formats", () => {
  const strongSummary = "这是已有的完整公司摘要，包含公司定位、核心产品、客户情况、商业模式以及经营进展。".repeat(4);
  const result = mergeSupplementedRegenerationDraftData({
    title: "Acme", summary: strongSummary, companyIntro: "完整公司介绍。".repeat(60),
    companyIntroData: { basicInfo: { CEO: "Alice" } },
    selectedSections: { CEO: "Alice 是公司 CEO。", 核心业务: "企业软件平台。" },
    formattedSections: { CEO: { kind: "text", value: "Alice" } },
    fieldEvidence: [{ field: "CEO", sourceId: "old" }]
  }, {
    summary: "短摘要", companyIntro: "短介绍",
    companyIntroData: { basicInfo: {}, tags: ["AI"] },
    selectedSections: { CEO: "未知", 风险与问题: "客户集中度较高。" },
    formattedSections: { CEO: { kind: "text", value: "Unknown" }, 风险与问题: { kind: "text", value: "risk" } },
    fieldEvidence: [{ field: "CEO", sourceId: "new" }, { field: "风险与问题", sourceId: "risk" }]
  });
  assert.equal(result.summary, strongSummary);
  assert.match(result.companyIntro, /完整公司介绍/);
  assert.equal(result.selectedSections.CEO, "Alice 是公司 CEO。");
  assert.equal(result.selectedSections.风险与问题, "客户集中度较高。");
  assert.equal(result.formattedSections.CEO.value, "Alice");
  assert.equal(result.formattedSections.风险与问题.value, "risk");
  assert.deepEqual(result.companyIntroData.tags, ["AI"]);
  assert.equal(result.fieldEvidence.find(({ field }) => field === "CEO").sourceId, "new");
  assert.equal(Array.isArray(result.supplementalMergeDecisions), true);
});
