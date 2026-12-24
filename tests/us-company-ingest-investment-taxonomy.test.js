"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const taxonomy = require("../us-company/ingest/ingest-investment-taxonomy.js");

test("US ingest taxonomy normalizes state and falls back for invalid configuration", () => {
  const fallback = [{ level1: "默认", level2: ["默认项"] }];
  assert.deepEqual(taxonomy.normalizeCompanyTaxonomy(null), []);
  assert.deepEqual(taxonomy.normalizeCompanyTaxonomy([
    null, { level1: " AI ", level2: [" AI Agent ", "", null] },
    { level1: "bad", level2: "bad" }, { level1: "", level2: ["x"] }
  ]), [{ level1: "AI", level2: ["AI Agent"] }]);
  assert.equal(taxonomy.getCompanyTaxonomyFromState({}, fallback), fallback);
  assert.deepEqual(taxonomy.getCompanyTaxonomyFromState({ companyTaxonomy: [{ level1: "AI", level2: ["大模型"] }] }, fallback), [{ level1: "AI", level2: ["大模型"] }]);
});

test("US ingest taxonomy scores contextual aliases and ignores listings or weak mentions", () => {
  const configured = [
    { level1: "AI", level2: ["大模型", "AI Agent", "AI Infra", "数据智能"] },
    { level1: "半导体", level2: ["芯片设计", "AI 芯片", "EDA", "先进封装"] },
    { level1: "企业服务", level2: ["IT 运维", "企业 AI", "工业软件", "智能制造"] },
    { level1: "医疗", level2: ["医疗器械", "创新药", "AI 医疗", "数字疗法"] },
    { level1: "其他", level2: ["游戏"] }
  ];
  assert.equal(taxonomy.inferInvestmentField("", configured, { noEvidenceText: "NONE" }), "NONE");
  assert.equal(taxonomy.inferInvestmentField("新闻仅提到大模型关键词", configured, { noEvidenceText: "NONE" }), "NONE");
  assert.match(taxonomy.inferInvestmentField("公司专注大语言模型产品，并提供AI Agent平台和AI基础设施解决方案。", configured), /一级类目：AI/);
  assert.match(taxonomy.inferInvestmentField("公司研发IC设计产品并量产AI芯片。", configured), /半导体/);
  const listing = configured.map(({ level1, level2 }) => `${level1}:${level2.join("、")}`).join("；");
  assert.equal(taxonomy.inferInvestmentField(listing, configured, { noEvidenceText: "LIST" }), "LIST");
});
