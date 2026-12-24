"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  attachAcceptedSourceIds,
  buildAnalysisPages,
  buildIdentityCompany,
  createSourceSupplementArtifacts,
  fieldMappingsForUrl,
  lineageForUrl,
  markAttemptRelevance,
  mergeSources,
  mergeUrls,
  selectReconciledFields
} = require("../us-company/source-supplement-artifacts.js");

test("US source supplement records translated field mappings against original URL", () => {
  const analysis = {
    translationProvenance: {
      sourceLanguage: "english",
      citations: [{
        citation: "[S1]",
        fieldName: "核心业务",
        sourceUrl: "https://example.com/original"
      }]
    }
  };

  assert.deepEqual(fieldMappingsForUrl(analysis, "https://example.com/original"), [{
    field: "核心业务",
    label: "核心业务"
  }]);
  assert.deepEqual(lineageForUrl(analysis, "https://example.com/original"), {
    originalUrl: "https://example.com/original",
    translatedFrom: "https://example.com/original",
    language: "english"
  });
});

test("US source supplement artifacts build and deduplicate persisted source material", () => {
  const classifyUsCompanySource = (page) => ({
    sourceType: page.url.includes("official") ? "official" : "media",
    sourceStrength: page.url.includes("official") ? "strong" : "medium"
  });
  const artifacts = createSourceSupplementArtifacts({ classifyUsCompanySource, now: () => 42 });
  const source = artifacts.buildSource("company_1", {
    url: "https://official.test/about", rawText: "official body"
  }, 1, "2026-08-18T00:00:00.000Z");
  assert.equal(source.id, "company_1:manual_source_42_2");
  assert.equal(source.title, source.url);
  assert.equal(source.sourceType, "official");

  const materials = artifacts.mergeMaterials([
    { sourceUrl: "https://official.test/about?utm_source=old", text: "old" },
    { sourceUrl: "", text: "ignored" }
  ], [{
    url: "https://official.test/about", title: "About", rawText: "new"
  }], "2026-08-18T00:00:00.000Z");
  assert.equal(materials.length, 1);
  assert.equal(materials[0].text, "new");
});

test("US source supplement artifacts reconcile attempts ids fields lineage and URLs", () => {
  const attempts = [
    { url: "https://a.test", status: "fetched" },
    { url: "https://b.test", status: "fetched" },
    { url: "https://c.test", status: "failed", sourceId: "keep" }
  ];
  markAttemptRelevance(attempts, [{ url: "https://a.test" }], new Set(["https://b.test/"]));
  assert.deepEqual(attempts.map((item) => item.evaluationStatus || ""), ["supporting", "rejected", ""]);
  assert.match(attempts[1].evaluationReason, /已经存在/);
  attachAcceptedSourceIds(attempts, [{ id: "source_a", url: "https://a.test" }]);
  assert.equal(attempts[0].sourceId, "source_a");
  assert.equal(attempts[2].sourceId, "keep");

  const analysis = {
    sourceEvidence: [{ field: "CEO", sourceUrl: "https://a.test" }],
    fieldConfidence: [{ fieldKey: "融资", fieldLabel: "融资情况", url: "https://a.test" }],
    fieldEvidence: [{
      fieldKey: "产品", fieldLabel: "产品与服务",
      sources: [{ sourcePath: "https://a.test" }, { url: "https://other.test" }]
    }],
    translationProvenance: {
      sourceLanguage: "en",
      citations: [{ fieldName: "CEO", originalUrl: "https://a.test", translatedUrl: "https://translated.test" }]
    }
  };
  assert.deepEqual(fieldMappingsForUrl(analysis, "https://a.test"), [
    { field: "CEO", label: "CEO" },
    { field: "融资", label: "融资情况" },
    { field: "产品", label: "产品与服务" }
  ]);
  assert.equal(lineageForUrl(analysis, "https://a.test").language, "en");
  assert.deepEqual(lineageForUrl({}, "https://none.test"), {
    originalUrl: "https://none.test", translatedFrom: "", language: ""
  });
  assert.deepEqual(mergeUrls(["https://a.test?utm_source=x", ""], ["https://a.test", "https://b.test"]), [
    "https://a.test/", "https://b.test/"
  ]);
});

test("US source supplement artifacts project identity analysis pages and reconciled fields", () => {
  assert.deepEqual(buildIdentityCompany({ title: "Acme" }), {
    title: "Acme", nameEn: "Acme", companyName: "Acme"
  });
  const pages = buildAnalysisPages([
    { sourceUrl: "https://a.test", sourceTitle: "Stored", content: "stored" },
    { sourceUrl: "", text: "ignored" }
  ], [
    { url: "https://a.test", title: "Fetched", rawText: "fresh", type: "media" },
    { url: "https://b.test", excerpt: "second", sourceStrength: "medium" }
  ]);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].rawText, "fresh");
  assert.equal(pages[1].rawText, "second");
  assert.equal(mergeSources([{ url: "https://a.test", id: "old" }], [
    { sourceUrl: "https://a.test", id: "new" }, { url: "", id: "ignored" }
  ])[0].id, "new");
  assert.deepEqual(selectReconciledFields({ website: "https://acme.test", ceo: "Alice", unrelated: true }), {
    website: "https://acme.test", ceo: "Alice"
  });
});
