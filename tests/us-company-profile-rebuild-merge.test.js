const assert = require("node:assert/strict");
const test = require("node:test");

const merge = require("../us-company/profile-rebuild-merge.js");

test("US profile AI merge replaces narrative fields and preserves unresolved verification", () => {
  const result = merge.mergeUsCompanyAiResult({
    summary: "old",
    oneLinerZh: "old line",
    descriptionZh: "old description",
    verificationIssues: ["old issue"],
    enrichmentError: "old error",
    sections: { 公司简介: "old intro", 自定义: "keep" },
    companyIntroData: { oneLine: "old", basicInfo: { website: "old" }, custom: true },
    formattedSections: { old: true },
    confidence: 0.2,
    engine: "old"
  }, {
    oneLinerZh: "new line",
    companyIntro: "new intro",
    sections: { 公司简介: "new section", 核心业务: "business", 行业地位: "leader" },
    companyIntroData: { basicInfo: { website: "new" } },
    formattedSections: { current: true },
    confidence: 0.9,
    engine: "ai"
  });
  assert.equal(result.summary, "new line");
  assert.equal(result.descriptionZh, "new line");
  assert.deepEqual(result.verificationIssues, ["old issue"]);
  assert.equal(result.enrichmentError, "");
  assert.equal(result.sections.产品与服务, undefined);
  assert.equal(result.sections.市场与行业, "leader");
  assert.equal(result.sections.自定义, "keep");
  assert.equal(result.companyIntroData.oneLine, undefined);
  assert.equal(result.companyIntroData.basicInfo.website, "new");
});

test("US profile AI merge adds new issues and only removes explicitly resolved issues", () => {
  const result = merge.mergeUsCompanyAiResult({
    verificationIssues: ["resolved issue", "keep issue"]
  }, {
    verificationIssues: ["new issue", "keep issue"],
    resolvedVerificationIssues: ["resolved issue"]
  });

  assert.deepEqual(result.verificationIssues, ["keep issue", "new issue"]);
});

test("US profile AI merge preserves translation source lineage", () => {
  const result = merge.mergeUsCompanyAiResult({
    translationProvenance: {
      sourceLanguage: "english",
      citations: [{ citation: "[S1]", sourceId: "s1", sourceUrl: "https://old.test" }]
    }
  }, {
    translationProvenance: {
      sourceLanguage: "english",
      citations: [{ citation: "[S2]", sourceId: "s2", sourceUrl: "https://new.test", fieldName: "核心业务" }]
    }
  });

  assert.deepEqual(result.translationProvenance.citations.map((item) => item.sourceId), ["s1", "s2"]);
});

test("US profile AI merge dedupes and clears empty translation lineage", () => {
  const citation = { citation: "[S1]", sourceId: "s1", sourceUrl: "https://same.test" };
  assert.equal(merge.mergeTranslationProvenance({}, {}), undefined);
  assert.deepEqual(merge.mergeTranslationProvenance({ citations: [citation] }, {
    sourceLanguage: "english",
    citations: [citation]
  }), { sourceLanguage: "english", citations: [citation] });
});

test("US profile AI merge preserves independent products and clears exact core-business copies", () => {
  const independent = merge.mergeUsCompanyAiResult({}, {
    sections: { 核心业务: "企业工作流平台。", 产品与服务: "流程编排器和审计控制台。" }
  });
  const copied = merge.mergeUsCompanyAiResult({}, {
    sections: { 核心业务: "企业工作流平台。", 产品与服务: " 企业工作流平台。 " }
  });

  assert.equal(independent.sections.产品与服务, "流程编排器和审计控制台。");
  assert.equal(copied.sections.产品与服务, "");
});

test("US profile AI merge preserves old issues only when no profile content is generated", () => {
  const result = merge.mergeUsCompanyAiResult({
    verificationIssues: ["issue"],
    enrichmentError: "error",
    summary: "old"
  }, { verificationIssues: "bad", sections: null });
  assert.deepEqual(result.verificationIssues, ["issue"]);
  assert.equal(result.enrichmentError, "error");
  assert.equal(result.summary, "old");
});

test("US profile canonical overlays replace only valid canonical objects", () => {
  assert.deepEqual(merge.overlayCanonicalCompanyIntroData({
    basicInfo: { a: 1 },
    financing: { b: 2 },
    ownership: { c: 3 }
  }, { basicInfo: { old: true }, custom: true }), {
    basicInfo: { a: 1 },
    financing: { b: 2 },
    ownership: { c: 3 },
    custom: true
  });
  assert.deepEqual(merge.overlayCanonicalCompanyIntroData({ basicInfo: [] }, null), {});
  assert.deepEqual(merge.overlayCanonicalFormattedSections({
    公司基本信息: { a: 1 },
    本轮融资: { b: 2 },
    融资历史: { c: 3 }
  }, { custom: true }), {
    公司基本信息: { a: 1 },
    本轮融资: { b: 2 },
    融资历史: { c: 3 },
    custom: true
  });
});

test("US profile cleaners remove generated narratives and normalize result shapes", () => {
  const stripped = merge.stripAiNarrativeSections({ 公司简介: "drop", US雷达核验问题: "drop", 自定义: "keep" });
  assert.deepEqual(stripped, { 自定义: "keep" });
  assert.deepEqual(merge.stripAiNarrativeSections(null), {});
  assert.deepEqual(merge.sanitizeExistingCompanyIntroDataForAi({ oneLine: "drop", progress: "drop", custom: "keep" }), { custom: "keep" });
  assert.deepEqual(merge.sanitizeExistingCompanyIntroDataForAi([]), {});
  assert.deepEqual(merge.normalizeUsCompanyAiResult({ sections: [], formattedSections: null, companyIntroData: "bad" }), {
    type: "公司",
    sections: {},
    formattedSections: {},
    companyIntroData: {}
  });
});

test("US profile object mergers recursively prefer their selected side and compact empties", () => {
  assert.deepEqual(merge.mergeObjectsPreferExisting({ nested: { generated: 1 }, empty: "" }, {
    nested: { existing: 2 },
    keep: " yes ",
    nil: null
  }), { nested: { generated: 1, existing: 2 }, keep: " yes " });
  assert.deepEqual(merge.mergeObjectsPreferGenerated({
    nested: { generated: 1 },
    empty: "",
    nil: undefined
  }, { nested: { existing: 2 }, keep: true }), {
    nested: { existing: 2, generated: 1 },
    keep: true
  });
  assert.deepEqual(merge.mergeObjectsPreferGenerated([], []), {});
});

test("US profile array and stats helpers tolerate invalid values", () => {
  assert.deepEqual(merge.chooseLongerArray([1], [2, 3]), [2, 3]);
  assert.deepEqual(merge.chooseLongerArray([1, 2], [3]), [1, 2]);
  assert.deepEqual(merge.chooseLongerArray("bad", null), []);
  assert.deepEqual(merge.profileStats({
    sections: { a: 1 },
    companyIntroData: { b: 2 },
    formattedSections: { c: 3 },
    fieldEvidence: [1],
    timeline: [1, 2],
    companyIntro: " intro "
  }), {
    sections: 1,
    companyIntroDataKeys: 1,
    formattedSections: 1,
    fieldEvidence: 1,
    timeline: 2,
    hasCompanyIntro: true
  });
});

test("US profile timeline merge removes financing events duplicates and malformed rows", () => {
  const result = merge.mergeTimeline([
    null,
    { date: "2026", text: "Product launched" },
    { date: "2026", text: "Product launched" },
    { date: "2025", text: "Completed Series A funding" }
  ], [
    { date: "2024", text: "A轮融资获 $10M Capital 投资方支持" },
    { date: "2023", text: "Customer milestone" }
  ]);
  assert.deepEqual(result, [
    { date: "2026", text: "Product launched" },
    { date: "2023", text: "Customer milestone" }
  ]);
  assert.deepEqual(merge.mergeTimeline("bad", null), []);
});

test("US profile stable JSON sorts nested objects and preserves arrays", () => {
  assert.equal(merge.stableJson({ z: 1, a: { y: 2, b: 3 }, rows: [{ z: 1, a: 2 }] }), '{"a":{"b":3,"y":2},"rows":[{"a":2,"z":1}],"z":1}');
  assert.equal(merge.isPlainObject({}), true);
  assert.equal(merge.isPlainObject([]), false);
  assert.equal(merge.isPlainObject(null), false);
});

test("US profile rebuild resets stale financing sections and preserves all core slots", () => {
  const sections = merge.mergeRebuiltUsCompanySections({
    公司简介: "new intro",
    核心业务: ["workflow"],
    商业模式: { model: "subscription" },
    风险与问题: "  ",
    观点: null
  }, {
    公司简介: "old intro",
    本轮融资: "stale round",
    融资历史: "stale history",
    自定义: "keep"
  });
  assert.equal(sections.公司简介, "new intro");
  assert.equal(sections.本轮融资, "");
  assert.equal(sections.融资历史, "");
  assert.equal(sections.自定义, "keep");
  assert.equal(Object.prototype.hasOwnProperty.call(sections, "经营进展"), true);
  assert.equal(sections.风险与问题, "");
});

test("US profile targeted merge replaces only requested sections and their evidence", () => {
  const result = merge.mergeTargetedUsCompanyAnalysis({
    sections: { CEO: "Old CEO", 核心业务: "keep" },
    fieldEvidence: [
      { fieldLabel: "CEO", sources: [{ url: "https://old.test" }] },
      { field: "核心业务", sources: [{ url: "https://keep.test" }] }
    ],
    translationProvenance: {
      sourceLanguage: "en",
      citations: [{ fieldName: "CEO", sourceUrl: "https://old.test" }]
    },
    updated_at: "old-time"
  }, {
    sections: { CEO: "New CEO" },
    companyProfile: { executive: "new" },
    companyProfileQuality: { ok: true },
    companyProfileProjection: { CEO: "New CEO" },
    fieldEvidence: [
      { field: "sections.CEO", sources: [{ url: "https://new.test" }] },
      { field: "其他", sources: [] }
    ],
    translationProvenance: {
      sourceLanguage: "zh",
      citations: [
        { fieldName: "sections.CEO", sourceUrl: "https://new.test" },
        { fieldName: "其他", sourceUrl: "https://other.test" }
      ]
    },
    updatedAt: "new-time"
  }, ["sections.CEO", "缺失栏目", ""]);
  assert.equal(result.sections.CEO, "New CEO");
  assert.equal(result.sections.缺失栏目, "");
  assert.equal(result.sections.核心业务, "keep");
  assert.deepEqual(result.fieldEvidence.map((item) => item.field || item.fieldLabel), ["核心业务", "sections.CEO"]);
  assert.deepEqual(result.translationProvenance.citations.map((item) => item.sourceUrl), ["https://new.test"]);
  assert.equal(result.updatedAt, "new-time");

  const unchanged = merge.mergeTargetedUsCompanyAnalysis({ sections: [] }, {}, "bad");
  assert.deepEqual(unchanged.sections, {});
  assert.deepEqual(unchanged.translationProvenance, {});
});
