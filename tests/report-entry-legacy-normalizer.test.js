const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LEGACY_REPORT_REPAIR_CODES,
  normalizeLegacyReportEntry
} = require("../report/report-entry-legacy-normalizer.js");
const {
  createIndustryReportRecord,
  createLegacyIndustryEntry,
  fullIndustryBody
} = require("./fixtures/legacy-report-entries.js");

test("legacy report normalizer maps report refs into entry dto", () => {
  const report = createIndustryReportRecord();
  const result = normalizeLegacyReportEntry(createLegacyIndustryEntry({ sourceIds: [] }), report, {
    reportBody: fullIndustryBody
  });

  assert.equal(result.value.companyIntro, fullIndustryBody);
  assert.equal(result.value.companyIntroRef, report.reportRef);
  assert.equal(result.value.companyIntroBytes, report.reportBytes);
  assert.equal(result.value.companyIntroPreview, report.reportPreview);
  assert.equal(result.value.industryReportId, report.id);
  assert.deepEqual(result.value.sourceIds, ["src_industry"]);
  assert.ok(result.repairs.some((repair) => repair.code === LEGACY_REPORT_REPAIR_CODES.ENTRY_FIELDS_MISSING));
  assert.ok(result.repairs.some((repair) => repair.code === LEGACY_REPORT_REPAIR_CODES.SOURCE_IDS_AVAILABLE));
});

test("legacy report normalizer records broken report ref without faking full body from preview", () => {
  const report = createIndustryReportRecord();
  const result = normalizeLegacyReportEntry(createLegacyIndustryEntry(), report, {
    reportRefBroken: true,
    reportRefError: "missing content object"
  });

  assert.equal(result.value.companyIntro || "", "");
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].code, LEGACY_REPORT_REPAIR_CODES.REF_BROKEN);
  assert.equal(result.issues[0].severity, "blocking");
});

test("legacy report normalizer keeps existing entry source ids", () => {
  const result = normalizeLegacyReportEntry(createLegacyIndustryEntry({
    sourceIds: ["src_entry"]
  }), createIndustryReportRecord());

  assert.deepEqual(result.value.sourceIds, ["src_entry"]);
  assert.equal(result.repairs.some((repair) => repair.code === LEGACY_REPORT_REPAIR_CODES.SOURCE_IDS_AVAILABLE), false);
});
