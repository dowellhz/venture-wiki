const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applyCompanyFieldResult,
  normalizeGeneratedSummaryText,
  shouldPreserveExistingField
} = require("../us-company/profile-field-result-service.js");

test("US profile field result service strips source metadata from summary", () => {
  assert.equal(
    normalizeGeneratedSummaryText("来源地址：browser-local://file.pdf Acme 是一家企业 AI 公司。"),
    "Acme 是一家企业 AI 公司。"
  );
  assert.equal(normalizeGeneratedSummaryText("来源：browser-local://file.pdf"), "");
});

test("US profile field result service preserves existing revenue table over weaker financial output", () => {
  const existing = [
    "| 指标 | 2024年 |",
    "| --- | --- |",
    "| 营收 | 1000万美元 |"
  ].join("\n");

  assert.equal(shouldPreserveExistingField("财务与经营数据", existing, "客户数约 20 家。"), true);

  const sections = {};
  const formattedSections = {};
  const applied = applyCompanyFieldResult({
    field: { kind: "section", name: "财务与经营数据" },
    result: { text: "客户数约 20 家。" },
    fallback: { summary: "", sections: { 财务与经营数据: existing } },
    sections,
    formattedSections,
    currentSummary: ""
  });

  assert.equal(applied.preservedExisting, true);
  assert.equal(applied.finalValue, existing);
  assert.equal(sections["财务与经营数据"], existing);
  assert.deepEqual(formattedSections, {});
});

test("US profile field result service applies normal section output", () => {
  const sections = {};
  const applied = applyCompanyFieldResult({
    field: { kind: "section", name: "公司定位" },
    result: { text: "Acme 面向企业客户提供 AI 工作流平台。" },
    fallback: { summary: "", sections: {} },
    sections,
    formattedSections: {},
    currentSummary: ""
  });

  assert.equal(applied.finalValue, "Acme 面向企业客户提供 AI 工作流平台。");
  assert.equal(sections["公司定位"], "Acme 面向企业客户提供 AI 工作流平台。");
});

test("US profile field result service normalizes investment analysis source wording", () => {
  const sections = {};
  const applied = applyCompanyFieldResult({
    field: { kind: "section", name: "技术与产品壁垒" },
    result: { text: "官网自述性能提升 2 倍，公司自述数据未经核验。" },
    fallback: { summary: "", sections: {} },
    sections,
    formattedSections: {},
    currentSummary: ""
  });

  assert.equal(applied.finalValue, "官网公开信息性能提升 2 倍，公开来源中的单方信息数据未经核验。");
  assert.equal(sections.技术与产品壁垒, applied.finalValue);
});
