"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applySourceCorrectionExclusions,
  filterSourceCorrectionExcludedPages,
  normalizeSourceUrl
} = require("../us-company/source-correction-exclusion-service.js");

test("source correction exclusions remove rejected URLs from every persisted source projection", () => {
  const rejected = "https://noise.example/company/?utm_source=radar#team";
  const result = applySourceCorrectionExclusions({
    sourceUrl: rejected,
    sourceUrls: [rejected, "https://trusted.example/news"],
    sourceMaterials: [{ url: rejected }, { url: "https://trusted.example/news" }],
    sourceExcerpts: [{ sourceUrl: rejected }, { sourceUrl: "https://trusted.example/news" }],
    sourceEvidence: [{ sourceUrl: rejected }, { sourceUrl: "https://trusted.example/news" }],
    sourceCorrection: { excludedUrls: ["https://noise.example/company"] }
  }, [{ url: rejected }, { url: "https://trusted.example/news" }]);

  assert.equal(result.company.sourceUrl, "");
  assert.deepEqual(result.company.sourceUrls, ["https://trusted.example/news"]);
  assert.equal(result.company.sourceMaterials.length, 1);
  assert.equal(result.company.sourceExcerpts.length, 1);
  assert.equal(result.company.sourceEvidence.length, 1);
  assert.equal(result.sources.length, 1);
  assert.deepEqual([...result.removedUrls], ["https://noise.example/company"]);
});

test("source correction exclusions include correction history and leave audit metadata intact", () => {
  const company = {
    sourceUrls: ["https://old.example/noise", "https://trusted.example"],
    sourceCorrectionHistory: [{ excludedUrls: ["https://old.example/noise/"] }]
  };
  const result = applySourceCorrectionExclusions(company);
  assert.deepEqual(result.company.sourceUrls, ["https://trusted.example"]);
  assert.deepEqual(result.company.sourceCorrectionHistory, company.sourceCorrectionHistory);
});

test("source correction exclusions filter fetched pages before evidence projection", () => {
  const pages = [{ url: "https://noise.example/path?utm_source=radar" }, { url: "https://trusted.example" }];
  const filtered = filterSourceCorrectionExcludedPages(pages, { excludedUrls: ["https://noise.example/path"] });
  assert.deepEqual(filtered, [{ url: "https://trusted.example" }]);
  assert.equal(normalizeSourceUrl("us-company-radar://manual/acme"), "");
  assert.notEqual(normalizeSourceUrl("https://news.example/item?id=1"), normalizeSourceUrl("https://news.example/item?id=2"));
});
