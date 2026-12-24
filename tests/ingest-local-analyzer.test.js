const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildModelMaterialInput,
  fillMissingSections,
  normalizeAnalysisResult,
  selectSectionsForAnalysis
} = require("../ingest/local-analyzer.js");

function createNormalizer() {
  return {
    normalizeWikiText: (value) => String(value || "").trim(),
    stripSourceMetadata: (value) => String(value || "").replace("SOURCE:", "").trim(),
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    cleanText: (value) => `clean:${String(value || "")}`,
    summarize: (value) => String(value || "").slice(0, 20),
    normalizeSections: (_type, sections) => ({ ...sections }),
    isMissingInfo: (value) => value === "missing",
    extractSectionsFromText: () => ({ A: "extracted A" })
  };
}

test("local analyzer model input uses cleaned text only above minimum and caps length", () => {
  const deps = {
    cleanPublicPageText: (value) => String(value).replace(/noise/g, ""),
    normalizeWikiText: (value) => String(value || "").trim(),
    minParsedTextLength: 10,
    intakeRules: { maxModelInputLength: 12 }
  };
  assert.equal(buildModelMaterialInput("noise short", deps), "noise short");
  assert.equal(buildModelMaterialInput("clean content with detail", deps), "clean conten");
});

test("local analyzer fills missing template sections from extraction and fallback", () => {
  const deps = {
    templates: { 行业: ["A", "B", "C"] },
    normalizer: createNormalizer()
  };
  const result = fillMissingSections("行业", { A: "kept", B: "missing" }, "body", deps);
  assert.equal(result.A, "kept");
  assert.match(result.B, /当前来源未找到/);
  assert.match(result.C, /当前来源未找到/);
});

test("local analyzer normalizes non-company output defaults and cleaned text fallback", () => {
  const normalizer = createNormalizer();
  const result = normalizeAnalysisResult({
    title: " Report ",
    type: "unknown",
    summary: " SOURCE: summary ",
    companyIntro: " intro ",
    cleanedText: "",
    sections: null,
    confidence: null,
    engine: ""
  }, {
    templates: { 内部项目: [] },
    normalizer
  });
  assert.equal(result.title, "Report");
  assert.equal(result.type, "内部项目");
  assert.equal(result.summary, "summary");
  assert.equal(result.companyIntro, "intro");
  assert.equal(result.cleanedText, "clean:");
  assert.equal(result.confidence, "");
  assert.equal(result.engine, "local");
});

test("local analyzer selects deepseek sections and fills local missing sections", () => {
  const normalizer = createNormalizer();
  const deps = { templates: { 行业: ["A"] }, normalizer };
  const deepseek = selectSectionsForAnalysis("行业", {
    engine: "deepseek",
    sections: { A: "model value" },
    companyIntro: "intro"
  }, "body", deps);
  assert.equal(deepseek.A, "model value");

  const local = selectSectionsForAnalysis("行业", {
    engine: "local",
    sections: { A: "local value" }
  }, "body", deps);
  assert.equal(local.A, "local value");

  const empty = selectSectionsForAnalysis("行业", { engine: "local", sections: null }, "body", deps);
  assert.deepEqual(empty, { A: "body" });
});
