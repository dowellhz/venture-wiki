"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSourcePageService, isIndependentSourceClassification } = require("../us-company/enrichment/source-page-service.js");

function createService() {
  return createSourcePageService({
    classifyUsCompanySource: (page = {}) => ({
      sourceType: page.sourceType || (String(page.url || "").includes("official") ? "official_site" : "external_article"),
      sourceStrength: page.sourceStrength || (String(page.url || "").includes("strong") ? "strong" : "medium"),
      blocked: Boolean(page.blocked || /blocked/.test(String(page.url || "")))
    }),
    hostname: (value) => { try { return new URL(value).hostname; } catch { return ""; } },
    normalizeText: (value) => String(value || "").replace(/\s+/g, " ").trim(),
    normalizeUrlForCompare: (value) => String(value || "").replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase()
  });
}

test("source page service classifies pages and summarizes relevance buckets", () => {
  const service = createService();
  const pages = Array.from({ length: 32 }, (_, index) => ({
    url: index === 31 ? "" : `https://${index === 0 ? "official" : "source"}${index}.test`,
    title: index === 31 ? "title-only" : "",
    query: index ? "q" : "", intent: index ? "funding" : "", rawText: index ? "body" : "",
    sourceType: index === 2 ? "api_required" : "external_article",
    sourceStrength: index === 1 ? "weak" : index === 3 ? "strong" : "medium",
    blocked: index === 4
  }));
  const classified = service.classifySearchPages(pages, "now");
  assert.equal(classified.length, 30);
  assert.equal(classified[0].hasRawText, false);
  assert.equal(classified[1].hasRawText, true);
  assert.equal(classified[4].blocked, true);

  const summary = service.summarizeClassifications([
    { sourceType: "official_site", sourceStrength: "strong" },
    { sourceType: "external_article", sourceStrength: "medium" },
    { sourceType: "api_required", sourceStrength: "weak", blocked: true },
    { sourceType: "unknown", relevant: false, blocked: true },
    { sourceType: "other", sourceStrength: "weak" },
    { sourceType: "external_article", sourceStrength: "strong", blocked: true },
    { sourceType: "" }
  ]);
  assert.deepEqual({ total: summary.total, relevant: summary.relevant, irrelevant: summary.irrelevant }, { total: 7, relevant: 6, irrelevant: 1 });
  assert.equal(summary.usable, 4);
  assert.equal(summary.independentSources, 2);
  assert.equal(summary.apiRequired, 1);
  assert.equal(summary.strong, 1);
  assert.equal(summary.medium, 1);
  assert.equal(summary.weak, 2);
  assert.equal(summary.byType.unknown, 1);
  assert.equal(service.summarizeClassifications(null).total, 0);
});

test("source page service merges candidate discovery pages and blocked duplicates", () => {
  const service = createService();
  const existingPages = [
    { url: "https://primary.test", title: "Fetched", rawText: "fetched body", status: 200 },
    { url: "https://extra.test", title: "Extra", rawText: "extra" }
  ];
  const merged = service.mergeCandidateSourcePage({
    nameEn: "Acme", sourceUrl: "https://primary.test", sourceTitle: "Discovery", sourceSummary: "summary", sourceExcerpt: "excerpt",
    sourceUrls: ["", "https://primary.test", "https://second.test", null]
  }, existingPages);
  assert.equal(merged.length, 3);
  const primary = merged.find(({ url }) => url === "https://primary.test");
  assert.equal(primary.title, "Discovery");
  assert.equal(primary.rawText, "excerpt");

  const blockedDuplicate = service.mergeCandidateSourcePage({ sourceUrl: "https://blocked.test", sourceExcerpt: "candidate" }, [
    { url: "https://blocked.test", title: "Blocked", rawText: "captcha", status: 403 }
  ])[0];
  assert.equal(blockedDuplicate.rawText, "candidate");
  assert.equal(blockedDuplicate.status, "");
  assert.deepEqual(service.mergeCandidateSourcePage({}, existingPages), existingPages);
});

test("source page service builds excerpts and materials with evidence and caps", () => {
  const service = createService();
  const pages = [
    { url: "https://strong.test", title: "Funding", searchSummary: "Intro sentence. Acme raised Series A funding led by Fund. Tail." },
    { url: "https://long.test", title: "Long", rawText: `Acme builds software ${"x".repeat(7000)}` },
    { url: "https://empty.test", title: "Empty" }
  ];
  const evidence = [
    { sourceUrl: "https://strong.test", field: "funding" },
    { sourceUrl: "https://strong.test", field: "source" },
    { sourceUrl: "https://strong.test", field: "funding" },
    { sourceUrl: "", field: "ignored" }
  ];
  const excerpts = service.buildSourceExcerpts(pages, evidence, "now");
  assert.equal(excerpts.length, 2);
  assert.match(excerpts[0].excerpt, /raised Series A/);
  assert.deepEqual(excerpts[0].evidenceFields, ["funding"]);
  const materials = service.buildSourceMaterials(pages, "now");
  assert.equal(materials.length, 2);
  assert.equal(materials[1].text.endsWith("..."), true);
  assert.equal(materials[1].text.length <= 6003, true);
});

test("source page service merges source artifacts and drops stale or unsafe evidence", () => {
  const service = createService();
  const next = [
    { sourceUrl: "https://one.test?a=1", sourceTitle: "One", text: "new", excerpt: "new excerpt" },
    { sourceUrl: "https://blocked.test", text: "blocked", excerpt: "blocked", sourceRelevant: true },
    { sourceUrl: "https://irrelevant.test", text: "bad", excerpt: "bad", sourceRelevant: false },
    { sourceUrl: "", sourceTitle: "Title key", text: "title text", excerpt: "title excerpt" },
    { sourceUrl: "https://empty.test", text: "", excerpt: "" }
  ];
  const previous = [
    next[0],
    { sourceUrl: "https://one.test?a=1", text: "duplicate" },
    { sourceUrl: "https://stale.test", text: "stale", excerpt: "stale" }
  ];
  const materials = service.mergeSourceMaterials(previous, next);
  assert.deepEqual(materials.map(({ text }) => text), ["new", "title text"]);
  const excerpts = service.mergeSourceExcerpts(previous, next);
  assert.deepEqual(excerpts.map(({ excerpt }) => excerpt), ["new excerpt", "title excerpt"]);
  assert.deepEqual(service.mergeSourceMaterials("bad", "bad"), []);
});

test("source page service infers official websites and independent classifications", () => {
  const service = createService();
  assert.equal(service.inferWebsite({ nameEn: "Acme AI" }, { url: "bad" }), "");
  assert.equal(service.inferWebsite({ nameEn: "Acme" }, { url: "https://techcrunch.com/acme" }), "");
  assert.equal(service.inferWebsite({ companyName: "Acme AI" }, { url: "https://acmeai.com/about" }), "https://acmeai.com");
  assert.equal(service.inferWebsite({ nameEn: "Different" }, { url: "https://acmeai.com" }), "");
  assert.equal(isIndependentSourceClassification(null), false);
  assert.equal(isIndependentSourceClassification({ sourceType: "official_site" }), true);
  assert.equal(isIndependentSourceClassification({ sourceType: "funding_news", blocked: true }), false);
  assert.equal(isIndependentSourceClassification({ sourceType: "other", relevant: true }), false);
});
