"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildUsCompanyFieldEvidence, mergeUsCompanyFieldEvidence
} = require("../us-company/profile-evidence-builder.js");
const {
  buildUsCompanyTranslationFieldEvidence,
  classifyCitationEvidenceStatus,
  validFieldCitations
} = require("../us-company/profile-translation-evidence-service.js");

test("US profile evidence builder prefers field confidence and maps evidence status", () => {
  const rows = buildUsCompanyFieldEvidence({ fieldConfidence: [
    { field: "website", value: "https://acme.test", evidenceCount: 2, sourceUrl: "https://source.test", sourceTitle: "Source", confidence: "high" },
    { field: "investors", value: ["A", "B"], evidenceCount: 1, sourceUrl: "https://other.test" },
    { field: "fundingRound", value: "Seed", evidenceCount: 0 },
    { field: "empty", value: "" }
  ] }, [
    { id: "s1", url: "https://source.test" }
  ]);
  assert.deepEqual(rows.map(({ status }) => status), ["verified", "single", "weak"]);
  assert.equal(rows[0].fieldLabel, "官网");
  assert.equal(rows[0].sources[0].sourceId, "s1");
  assert.equal(rows[1].valuePreview, "A、B");
  assert.equal(rows[2].sources.length, 0);
});

test("US profile evidence builder falls back to source evidence rows", () => {
  const rows = buildUsCompanyFieldEvidence({ sourceEvidence: [
    { field: "fundingAmount", value: "$10M", sourceUrl: "https://news.test", sourceTitle: "News", sourceStrength: "medium" },
    { field: "headquartersText", value: "San Francisco" },
    { field: "founders", value: ["Alice"] }
  ] }, null);
  assert.equal(rows[0].fieldLabel, "融资金额");
  assert.equal(rows[0].status, "single");
  assert.equal(rows[0].confidence, "medium");
  assert.equal(rows[1].fieldLabel, "总部");
  assert.equal(rows[2].fieldLabel, "创始团队");
});

test("US profile evidence merge removes duplicates, malformed and empty keys", () => {
  const row = { fieldKey: "CEO", valuePreview: "Alice", sources: [{ sourceId: "s1", sourcePath: "url" }] };
  assert.deepEqual(mergeUsCompanyFieldEvidence([row, row], [row]), [row]);
  assert.deepEqual(mergeUsCompanyFieldEvidence(null, [null, {}, { fieldKey: "risk", valuePreview: "Risk", sources: [] }]), [
    { fieldKey: "risk", valuePreview: "Risk", sources: [] }
  ]);
});

test("US translated fields retain original URL and excerpt as structured evidence", () => {
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "MagicSchool",
    sections: { 核心业务: "为教师提供 AI 教学工具。[S1]" },
    translationProvenance: {
      sourceLanguage: "english",
      citations: [{
        citation: "[S1]",
        fieldName: "核心业务",
        sourceId: "source_1",
        sourceTitle: "MagicSchool About",
        sourceUrl: "https://www.magicschool.ai/about",
        originalExcerpt: "MagicSchool provides AI tools for educators."
      }]
    }
  }, [{
    id: "source_1",
    url: "https://www.magicschool.ai/about",
    sourceType: "official",
    title: "MagicSchool 官方网站",
    text: "MagicSchool provides AI tools for educators."
  }]);

  assert.equal(rows[0].fieldKey, "sections.核心业务");
  assert.equal(rows[0].status, "verified");
  assert.equal(rows[0].sources[0].sourceId, "source_1");
  assert.equal(rows[0].sources[0].url, "https://www.magicschool.ai/about");
  assert.match(rows[0].sources[0].originalExcerpt, /AI tools for educators/);
});

test("US translated evidence ignores invalid mappings and keeps non-official citations single", () => {
  assert.deepEqual(validFieldCitations(null), []);
  assert.deepEqual(validFieldCitations([
    null,
    { fieldName: "核心业务", citation: "[S1]" },
    { fieldName: "", citation: "[S1]", sourceUrl: "https://bad.test" }
  ]), []);
  assert.deepEqual(buildUsCompanyTranslationFieldEvidence({
    translationProvenance: { citations: [{ fieldName: "核心业务", citation: "[S1]", sourceUrl: "https://news.test" }] }
  }, []), []);
  assert.equal(classifyCitationEvidenceStatus([
    { sourceTrust: "media_database" },
    { sourceTrust: "media_database" }
  ]), "verified");
  assert.equal(classifyCitationEvidenceStatus([{ sourceTrust: "unknown" }]), "single");
});

test("US translated evidence resolves source by original URL and dedupes repeated citations", () => {
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "Acme",
    summary: "Acme 是企业软件公司。[S1]",
    translationProvenance: {
      citations: [{ fieldName: "summary", citation: "[S1]", sourceUrl: "https://news.test/acme" },
        { fieldName: "摘要", citation: "[S1]", originalSource: { url: "https://news.test/acme" } }]
    }
  }, [{
    id: "news_1",
    title: "Acme News",
    url: "https://news.test/acme",
    text: "Acme builds enterprise software."
  }]);

  assert.equal(rows[0].fieldKey, "summary");
  assert.equal(rows[0].sources.length, 1);
  assert.equal(rows[0].sources[0].sourceId, "news_1");
  assert.equal(rows[0].status, "single");
});

test("US translated evidence can overlay a saved field row and prefer citation source metadata", () => {
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "Acme",
    summary: "Acme 摘要",
    translationProvenance: {
      citations: [{
        fieldName: "摘要",
        citation: "[S1]",
        sourceId: "citation_id",
        sourceTitle: "Citation title",
        sourceUrl: "https://citation.test/acme",
        originalExcerpt: "Original citation excerpt"
      }]
    }
  }, [{
    id: "source_id",
    title: "Stored title",
    url: "https://stored.test/acme",
    text: "Stored source text"
  }], [{
    fieldKey: "summary",
    fieldLabel: "摘要",
    valuePreview: "Saved preview",
    sources: []
  }]);

  assert.equal(rows[0].fieldKey, "summary");
  assert.equal(rows[0].valuePreview, "Saved preview");
  assert.equal(rows[0].sources[0].sourceId, "citation_id");
  assert.equal(rows[0].sources[0].sourceTitle, "Citation title");
  assert.equal(rows[0].sources[0].quote, "Original citation excerpt");
});

test("US translated evidence falls back to source text for citation excerpt", () => {
  const longSummary = "A".repeat(220);
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "Acme",
    summary: longSummary,
    translationProvenance: {
      citations: [{ fieldName: "摘要", citation: "[S1]", sourceId: "s1" }]
    }
  }, [{
    id: "s1",
    sourceTitle: "Stored source",
    sourcePath: "https://stored.test/acme",
    rawText: "Stored original excerpt"
  }]);

  assert.match(rows[0].valuePreview, /…$/);
  assert.equal(rows[0].sources[0].sourcePath, "https://stored.test/acme");
  assert.equal(rows[0].sources[0].quote, "Stored original excerpt");
});

test("US translated evidence accepts originalUrl, source aliases and fallback titles", () => {
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "Acme",
    sections: { 核心业务: "Core business" },
    translationProvenance: {
      citations: [{
        fieldName: "sections.核心业务",
        citation: "[S1]",
        originalUrl: "https://source.test/core"
      }, {
        fieldName: "核心业务",
        citation: "[S2]",
        sourceId: "missing_source",
        sourceUrl: "https://fallback.test/core"
      }]
    }
  }, [{
    sourceId: "alias_id",
    sourceTitle: "Alias source",
    sourceUrl: "https://source.test/core",
    type: "company_website",
    excerpt: "Alias original excerpt"
  }]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].sources.length, 2);
  assert.deepEqual(rows.flatMap((row) => row.sources).map((source) => ({
    sourceId: source.sourceId,
    sourceTitle: source.sourceTitle,
    sourcePath: source.sourcePath,
    quote: source.quote,
    sourceTrust: source.sourceTrust
  })), [{
    sourceId: "alias_id",
    sourceTitle: "Alias source",
    sourcePath: "https://source.test/core",
    quote: "Alias original excerpt",
    sourceTrust: "official_page"
  }, {
    sourceId: "missing_source",
    sourceTitle: "https://fallback.test/core",
    sourcePath: "https://fallback.test/core",
    quote: "",
    sourceTrust: "unknown"
  }]);
});

test("US translated evidence supports source-only ids and ignores duplicate empty identities", () => {
  const rows = buildUsCompanyTranslationFieldEvidence({
    title: "Acme",
    summary: "Short summary",
    translationProvenance: {
      citations: [{ fieldName: "摘要", citation: "[S1]", sourceId: "s1" },
        { fieldName: "摘要", citation: "[S1]", sourceId: "s1" },
        { fieldName: "摘要", citation: "[S2]", sourceUrl: "https://url-only.test" }]
    }
  }, [{ id: "s1", originalExcerpt: "Original source-only excerpt" }]);

  assert.equal(rows[0].sources.length, 2);
  assert.equal(rows[0].sources[0].sourceTitle, "原始来源");
  assert.equal(rows[0].sources[0].quote, "Original source-only excerpt");
  assert.equal(rows[0].sources[1].sourceTitle, "https://url-only.test");
});

test("US evidence merge preserves conflict and upgrades independent single sources", () => {
  const merged = mergeUsCompanyFieldEvidence([{
    fieldKey: "risk",
    valuePreview: "风险",
    status: "conflict",
    confidence: 0.3,
    reasons: ["冲突"],
    conflicts: [{ kind: "amount" }],
    sources: [{ sourceId: "s1", sourcePath: "https://one.test" }]
  }], [{
    fieldKey: "risk",
    valuePreview: "风险",
    status: "single",
    confidence: 0.6,
    reasons: ["引用"],
    conflicts: [],
    sources: [{ sourceId: "s2", url: "https://two.test" }]
  }]);

  assert.equal(merged[0].status, "conflict");
  assert.equal(merged[0].confidence, 0.6);
  assert.equal(merged[0].sources.length, 2);
  assert.deepEqual(merged[0].reasons, ["冲突", "引用"]);
});

test("US evidence merge does not promote two single rows without source trust and keeps pending above weak", () => {
  const single = mergeUsCompanyFieldEvidence([{
    fieldKey: "business",
    valuePreview: "Business",
    status: "single",
    sources: [{ sourceId: "s1" }]
  }], [{
    fieldKey: "business",
    valuePreview: "Business",
    status: "single",
    sources: [{ sourceId: "s2" }]
  }]);
  const pending = mergeUsCompanyFieldEvidence([{
    fieldKey: "risk",
    valuePreview: "Pending",
    status: "pending",
    sources: []
  }], [{
    fieldKey: "risk",
    valuePreview: "Pending",
    status: "weak",
    sources: []
  }]);

  assert.equal(single[0].status, "single");
  assert.equal(pending[0].status, "pending");
});
