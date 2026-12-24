const assert = require("node:assert/strict");
const test = require("node:test");
const {
  PAPER_ANALYSIS,
  PROSPECTUS_ANALYSIS,
  RESEARCH_REPORT,
  CONTENT_TYPES,
  resolveIndustryEntryContentType,
  normalizeIndustryEntryContentType
} = require("../shared/industry-entry-content-type.js");

test("industry entry content types place research reports before document analyses", () => {
  assert.deepEqual(CONTENT_TYPES.map((item) => item.key), [RESEARCH_REPORT, PAPER_ANALYSIS, PROSPECTUS_ANALYSIS]);
});

test("industry entry content type recognizes prospectus analysis markers", () => {
  assert.equal(resolveIndustryEntryContentType({ researchTemplate: "prospectus_analysis" }), PROSPECTUS_ANALYSIS);
  assert.equal(resolveIndustryEntryContentType({ data: { contentType: "prospectus_analysis" } }), PROSPECTUS_ANALYSIS);
});

test("industry entry content type recognizes every supported paper marker", () => {
  assert.equal(resolveIndustryEntryContentType({ researchTemplate: "paper_analysis" }), PAPER_ANALYSIS);
  assert.equal(resolveIndustryEntryContentType({ researchPlan: { template: "paper_analysis" } }), PAPER_ANALYSIS);
  assert.equal(resolveIndustryEntryContentType({ data: { contentType: "paper_analysis" } }), PAPER_ANALYSIS);
});

test("industry entry content type treats other industry templates as research reports", () => {
  assert.equal(resolveIndustryEntryContentType({ researchTemplate: "industry_overview" }), RESEARCH_REPORT);
  assert.equal(resolveIndustryEntryContentType({}), RESEARCH_REPORT);
  assert.equal(normalizeIndustryEntryContentType("unknown"), "");
});
