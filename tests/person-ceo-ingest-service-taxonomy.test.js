const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");

test("person CEO ingest writes taxonomy-derived categories immediately", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    companyTaxonomy: [{ level1: "AI 与智能化", level2: ["大模型", "AI Infra"] }],
    entries: [{
      id: "company_1",
      type: "公司",
      title: "蓝海智能",
      status: "已发布",
      companyIntroData: { basicInfo: { CEO: "张三", 公司名称: "蓝海智能科技有限公司" } },
      sections: { 投资领域: "大模型" }
    }]
  };

  service.upsertCeoPersonsForCompany(state, state.entries[0]);

  const person = state.entries.find((entry) => entry.type === "人物");
  assert.deepEqual(person.personProfile.industryCategories, [
    { level1: "AI 与智能化", level2: "大模型" }
  ]);
  assert.equal(person.sections.行业分类, "AI 与智能化 / 大模型");
});

test("person CEO ingest only uses dirty investment field for taxonomy matching", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    companyTaxonomy: [{ level1: "医疗健康", level2: ["创新药"] }],
    entries: [{
      id: "company_1",
      type: "公司",
      title: "高光制药",
      status: "已发布",
      companyIntroData: { basicInfo: { CEO: "梁从新", 公司名称: "高光制药" } },
      sections: { 投资领域: "专注于自身免疫性 / 炎症性疾病和神经退行性疾病创新疗法，创新药管线进入临床。" }
    }]
  };

  service.upsertCeoPersonsForCompany(state, state.entries[0]);

  const person = state.entries.find((entry) => entry.type === "人物");
  assert.deepEqual(person.personProfile.industryCategories, [
    { level1: "医疗健康", level2: "创新药" }
  ]);
  assert.equal(person.sections.行业分类, "医疗健康 / 创新药");
});

test("person CEO ingest filters dirty industry category labels when merging", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "孙天祥",
      status: "已发布",
      personProfile: {
        currentCompanies: ["Analemma"],
        companyRelations: [{ companyName: "Analemma", companyNames: ["Analemma"] }],
        industryCategories: [
          { level1: "一级类目", level2: "AI 与智能化" },
          { level1: "二级类目", level2: "数据智能 一级类目 / 汽车与出行" },
          { level1: "AI 与智能化", level2: "AI 应用" }
        ]
      },
      sections: { 关联公司: "Analemma" },
      personFacts: [],
      evidence: []
    }]
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "Analemma",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "孙天祥", 公司名称: "Analemma", 所属行业: "AI 与智能化：大模型" } },
    sections: { 投资领域: "二级类目：大模型；AI 与智能化：AI Infra" }
  };

  service.upsertCeoPersonsForCompany(state, company);

  const categories = state.entries.find((entry) => entry.id === "person_existing").personProfile.industryCategories;
  assert.deepEqual(categories, [
    { level1: "AI 与智能化", level2: "大模型" },
    { level1: "AI 与智能化", level2: "AI Infra" }
  ]);
});
