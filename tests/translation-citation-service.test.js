"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  protectTranslationCitations,
  recordTextCitationMappings,
  restoreTranslationCitations
} = require("../text/translation-citation-service.js");
const {
  attachTranslationCitationMappings: attachCompanyMappings
} = require("../company/ai/company-material-analysis-service.js");
const {
  attachTranslationCitationMappings: attachUsCompanyMappings
} = require("../us-company/profile-ai-service.js");
const {
  buildDraftRecord,
  buildSourceRecord
} = require("../ingest-pipeline/source-draft-builder.js");
const {
  preservedDraftMetadata
} = require("../entry/entry-published-entry-builder.js");

test("translation citations keep a one-to-one mapping to original sources", () => {
  const protectedInput = protectTranslationCitations(
    "Acme raised capital [S1] and launched a product [R2].",
    {
      sources: [
        { id: "source_1", title: "Funding release", url: "https://example.com/funding" },
        { id: "source_2", title: "Product page", url: "https://example.com/product" }
      ]
    }
  );
  const restored = restoreTranslationCitations(
    "Acme 完成融资 ⟦EW_CITATION_0_S1⟧，并发布产品 ⟦EW_CITATION_1_R2⟧。",
    protectedInput
  );

  assert.equal(restored.text, "Acme 完成融资 [S1]，并发布产品 [R2]。");
  assert.deepEqual(restored.citationMappings.map((item) => ({
    citation: item.citation,
    translatedCitation: item.translatedCitation,
    sourceId: item.sourceId,
    sourceUrl: item.sourceUrl
  })), [{
    citation: "[S1]",
    translatedCitation: "[S1]",
    sourceId: "source_1",
    sourceUrl: "https://example.com/funding"
  }, {
    citation: "[R2]",
    translatedCitation: "[R2]",
    sourceId: "source_2",
    sourceUrl: "https://example.com/product"
  }]);
});

test("translation citations resolve exact inline research source blocks before ordinal fallback", () => {
  const protectedInput = protectTranslationCitations([
    "[S1] Official site",
    "URL: https://acme.example",
    "Acme builds software.",
    "",
    "[R1] Funding report",
    "URL：https://news.example/acme",
    "Acme raised funding."
  ].join("\n"));

  assert.deepEqual(protectedInput.citationMappings.map((item) => ({
    citation: item.citation,
    title: item.sourceTitle,
    url: item.sourceUrl
  })), [{
    citation: "[S1]",
    title: "Official site",
    url: "https://acme.example"
  }, {
    citation: "[R1]",
    title: "Funding report",
    url: "https://news.example/acme"
  }]);
});

test("translation citations keep inline original excerpt and ordinal source id together", () => {
  const context = {};
  const mappings = recordTextCitationMappings(context, [
    "[S1] Official source",
    "原始URL：https://acme.example/about",
    "Acme builds software."
  ].join("\n"), {
    sources: [{ id: "source_1", title: "Official source", url: "https://acme.example/about" }]
  }, { fieldName: "公司简介" });

  assert.equal(mappings[0].sourceId, "source_1");
  assert.equal(mappings[0].sourceUrl, "https://acme.example/about");
  assert.match(mappings[0].originalExcerpt, /Acme builds software/);
  assert.equal(context.translationCitationMappings[0].fieldName, "公司简介");
});

test("translation citation recorder ignores empty mappings", () => {
  const context = {};
  assert.deepEqual(recordTextCitationMappings(context, "No citation", {}), []);
  assert.equal(context.translationCitationMappings, undefined);
});

test("translation citations reject a translation that loses a source marker", () => {
  const protectedInput = protectTranslationCitations("Claim [S1].");
  assert.throws(
    () => restoreTranslationCitations("译文没有标记。", protectedInput),
    /changed source citations/
  );
});

test("company analysis results persist translation provenance for later evidence processing", () => {
  const translation = {
    translated: true,
    detectedLanguage: "english",
    citationMappings: [{
      citation: "[S1]",
      sourceId: "source_1",
      sourceUrl: "https://example.com/source"
    }]
  };

  for (const attach of [attachCompanyMappings, attachUsCompanyMappings]) {
    const result = attach({ title: "Acme" }, translation);
    assert.equal(result.translationProvenance.sourceLanguage, "english");
    assert.equal(result.translationProvenance.citations[0].sourceId, "source_1");
    const fieldOnly = attach({ title: "Acme" }, {}, {
      translationCitationMappings: [{
        citation: "[R1]",
        sourceUrl: "https://example.com/research",
        fieldName: "商业模式"
      }]
    });
    assert.equal(fieldOnly.translationProvenance.citations[0].fieldName, "商业模式");
  }
});

test("source draft and published metadata keep translation provenance", () => {
  const translationProvenance = {
    sourceLanguage: "english",
    citations: [{ citation: "[S1]", sourceId: "source_1" }]
  };
  const analysis = {
    engine: "deepseek",
    translationProvenance,
    clearedSections: ["财务与经营数据", "核心业务"]
  };
  const material = { title: "memo", text: "source text" };
  const options = {};
  const source = buildSourceRecord({
    sourceId: "source_1",
    material,
    options,
    analysis,
    summary: "summary",
    cleanedText: "source text",
    createdAt: "2026-07-18T00:00:00.000Z"
  });
  const draft = buildDraftRecord({
    draftId: "draft_1",
    title: "Acme",
    type: "公司",
    summary: "summary",
    companyIntro: "intro",
    sections: {},
    material,
    options,
    sourceId: "source_1",
    analysis,
    createdAt: "2026-07-18T00:00:00.000Z"
  });

  assert.deepEqual(source.translationProvenance, translationProvenance);
  assert.deepEqual(draft.translationProvenance, translationProvenance);
  assert.deepEqual(draft.clearedSections, ["财务与经营数据"]);
  assert.deepEqual(
    preservedDraftMetadata(draft).translationProvenance,
    translationProvenance
  );
});
