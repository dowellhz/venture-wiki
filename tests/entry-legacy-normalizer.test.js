const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LEGACY_ENTRY_REPAIR_CODES,
  normalizeLegacyEntry
} = require("../entry/entry-legacy-normalizer.js");
const {
  createIndustryReportRecord,
  createLegacyIndustryEntry,
  createLegacySpeedEntry
} = require("./fixtures/legacy-report-entries.js");

test("legacy entry normalizer repairs missing markdown report metadata", () => {
  const report = createIndustryReportRecord();
  const result = normalizeLegacyEntry(createLegacyIndustryEntry(), { industryReport: report });

  assert.equal(result.value.renderMode, "markdown");
  assert.equal(result.value.industryReportId, report.id);
  assert.deepEqual(result.value.sourceIds, ["src_industry"]);
  assert.deepEqual(result.repairs.map((repair) => repair.code), [
    LEGACY_ENTRY_REPAIR_CODES.REPORT_RENDER_MODE_MISSING,
    LEGACY_ENTRY_REPAIR_CODES.REPORT_ID_MISSING,
    LEGACY_ENTRY_REPAIR_CODES.SOURCE_IDS_INVALID
  ]);
});

test("legacy entry normalizer preserves non-report render mode", () => {
  const result = normalizeLegacyEntry(createLegacyIndustryEntry({
    renderMode: "rich",
    industryReportId: "",
    sourceIds: []
  }), { industryReport: createIndustryReportRecord() });

  assert.equal(result.value.renderMode, "rich");
  assert.equal(result.repairs.some((repair) => repair.code === LEGACY_ENTRY_REPAIR_CODES.REPORT_RENDER_MODE_MISSING), false);
});

test("legacy entry normalizer records missing preview from hydrated content", () => {
  const result = normalizeLegacyEntry(createLegacySpeedEntry({
    companyIntro: "# 摘要\n\n完整速递正文",
    companyIntroPreview: "",
    sourceIds: ["src_speed"]
  }));

  assert.equal(result.value.companyIntroPreview, "# 摘要\n\n完整速递正文");
  assert.equal(result.repairs.at(-1).code, LEGACY_ENTRY_REPAIR_CODES.PREVIEW_MISSING);
});
