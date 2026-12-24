"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeUsCompanyAnalysisResult,
  normalizeAnalysisResult,
  syncCompanySectionsFromIntroData,
  buildUsCompanyFieldEvidence,
  collectCompanyIntroDataText,
  extractCompanySourceFacts,
  cleanUsCompanySectionBody,
  isMissingCompanySectionValue
} = require("../us-company/profile-postprocessor.js");

test("US profile postprocessor normalizes identity, citations and section pollution", () => {
  const result = normalizeUsCompanyAnalysisResult({
    nameEn: " Acme AI ", summary: "Acme AI是一家企业软件公司。[S1]", companyIntro: " Intro\r\n\r\n\r\nBody ",
    cleanedText: "", sections: {
      公司简介: "Acme AI 完成 1000 万美元 A 轮融资，由 Fund 领投。",
      财务与经营数据: "本轮融资1000万美元，投资方为 Fund。",
      核心业务: " 企业 AI 工作流。 "
    }, confidence: 0.9
  });
  assert.equal(result.title, "Acme AI");
  assert.equal(result.type, "公司");
  assert.equal(result.summary, "Acme AI是一家企业软件公司。[S1]");
  assert.equal(result.sections.公司简介, undefined);
  assert.equal(result.sections.财务与经营数据, undefined);
  assert.equal(result.sections.核心业务, "企业 AI 工作流。");
  assert.equal(result.cleanedText, "");
  assert.equal(result.confidence, "0.9");
  assert.equal(result.engine, "local");
});

test("profile analysis result supports non-company and custom normalizer fallbacks", () => {
  const normalizer = {
    normalizeWikiText: (value) => String(value || "").trim(),
    stripSourceMetadata: (value) => value,
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    cleanText: (value) => `clean:${value}`,
    normalizeSections: (_type, sections) => sections,
    isMissingInfo: () => false
  };
  const result = normalizeAnalysisResult({
    title: " Report ", type: "行业", summary: " summary ", companyIntro: " body ", cleanedText: " raw ", sections: null,
    formattedSections: null, engine: "custom"
  }, { templates: { 行业: true }, normalizer });
  assert.equal(result.type, "行业");
  assert.equal(result.companyIntro, "body");
  assert.deepEqual(result.companyIntroData, {});
  assert.deepEqual(result.sections, {});
  assert.equal(result.engine, "custom");

  const fallback = normalizeAnalysisResult({ title: "X", type: "unknown", cleanedText: "" }, { templates: {}, normalizer });
  assert.equal(fallback.type, "内部项目");
  assert.equal(fallback.cleanedText, "clean:");
});

test("profile section sync preserves strong values and fills industry and financing facts", () => {
  let sections = syncCompanySectionsFromIntroData({ 投资领域: "人工智能", 融资历史: "历史已核验", 财务与经营数据: "营收1亿元" }, {
    basicInfo: { 所属行业: "软件" }, financing: { content: "完成融资" }, progress: { financialMetrics: "营收2亿元" }
  });
  assert.equal(sections.投资领域, "人工智能");
  assert.equal(sections.融资历史, "历史已核验");
  assert.equal(sections.财务与经营数据, "营收1亿元");

  sections = syncCompanySectionsFromIntroData({}, {
    basicInfo: { 所属行业: "企业服务" },
    financing: { content: "公司于2024年完成A轮融资，投资方为 Alpha Fund。", rounds: [] },
    progress: { financialMetrics: "2025年营收达到2亿元。" }
  });
  assert.equal(sections.投资领域, "企业服务");
  assert.match(sections.融资历史, /A轮融资/);
  assert.equal(sections.财务与经营数据, "2025年营收达到2亿元。");

  sections = syncCompanySectionsFromIntroData({ 融资历史: "暂无相关可确认信息。", 财务与经营数据: "未披露" }, {
    financing: { rounds: [], content: "累计融资" },
    progress: { financialMetrics: "暂无" }
  }, { sourceText: "750+ Million RMB\nCumulative financing amount\n2600+ ㎡\nR&D Center\n20\nGranted invention patents" });
  assert.match(sections.融资历史, /750\+ Million RMB/);
  assert.match(sections.财务与经营数据, /研发中心2600\+㎡/);
  assert.match(sections.财务与经营数据, /授权发明专利20项/);
  assert.equal(syncCompanySectionsFromIntroData({}, { financing: { rounds: [{ round: "A" }] } }).融资历史, undefined);
});

test("profile source fact extraction handles labels, inline metrics and Chinese financing", () => {
  let facts = extractCompanySourceFacts("750+ Million RMB\nCumulative financing amount\n12000 ㎡\nManufacturing site\n2600+ ㎡\nR&D Center\n20\nGranted invention patents");
  assert.equal(facts.cumulativeFinancing, "750+ Million RMB");
  assert.equal(facts.manufacturingSite, "12000㎡");
  assert.equal(facts.rdCenter, "2600+㎡");
  assert.equal(facts.patents, "20");

  facts = extractCompanySourceFacts("累计融资金额达到3.5亿元；公司拥有 8000 sqm Manufacturing site 和 18项 Granted invention patents");
  assert.equal(facts.cumulativeFinancing, "3.5亿元");
  assert.match(facts.manufacturingSite, /8000 sqm/);
  assert.match(facts.patents, /18项/);
  assert.deepEqual(extractCompanySourceFacts(""), { cumulativeFinancing: "", manufacturingSite: "", rdCenter: "", patents: "" });
});

test("profile postprocessor recursively collects intro data and classifies missing text", () => {
  assert.equal(collectCompanyIntroDataText(null), "");
  const text = collectCompanyIntroDataText({ one: "alpha", nested: [1, null, { two: "beta" }], ignored: true });
  assert.match(text, /alpha/);
  assert.match(text, /1/);
  assert.match(text, /beta/);
  assert.doesNotMatch(text, /true/);

  assert.equal(isMissingCompanySectionValue("", {}), true);
  assert.equal(isMissingCompanySectionValue("custom", { isMissingInfo: () => true }), true);
  assert.equal(isMissingCompanySectionValue("无具体经营指标披露", {}), true);
  assert.equal(isMissingCompanySectionValue("营收达到1亿元", {}), false);
  assert.equal(cleanUsCompanySectionBody("风险与问题", ""), "");
  assert.equal(cleanUsCompanySectionBody("公司定位", "Acme 获得新一轮融资"), "");
  assert.equal(cleanUsCompanySectionBody("财务与经营数据", "融资1000万美元，同时客户达到100家"), "融资1000万美元，同时客户达到100家");
  assert.equal(cleanUsCompanySectionBody("近期动态", "，Acme announced a new product. ，It started delivery."), "Acme announced a new product. It started delivery.");
});

test("US profile evidence builder adapts source pages", () => {
  const evidence = buildUsCompanyFieldEvidence({
    title: "Acme", summary: "Acme是一家软件公司。", sections: { 核心业务: "企业软件" }
  }, [{ id: "s1", title: "Source", url: "https://source.example", text: "Acme是一家软件公司，提供企业软件。" }]);
  assert.equal(Array.isArray(evidence), true);
});
