const assert = require("node:assert/strict");
const test = require("node:test");

global.window = {};
global.window.WikiCompanyInvestmentCategoryMatcher = require("../shared/company-investment-category-matcher.js");
require("../frontend/company-directory-model.js");
require("../person/model/person-fact-model.js");
const personDirectoryModelFactory = require("../frontend/person-directory-model.js");
const companyDirectoryModel = global.window.WikiCompanyDirectoryModel.create({
  parseTimestampMs: (value) => Date.parse(value || "") || 0,
  resolveEntryIngestedAt: (entry) => entry.ingestedAt || entry.updatedAt || "",
  formatDisplayTimestamp: (value) => value || "",
  formatCompanyAliases: (entry) => entry.companyAliases || "",
  investmentFieldTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }]
});
const personDirectoryModel = personDirectoryModelFactory.create({
  companyDirectoryModel,
  personFactModel: global.window.WikiPersonFactModel.create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  })
});
const { create } = require("../frontend/wiki-directory-view-model.js");

test("wiki directory view model derives seeded persons from company CEOs", () => {
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }],
    entries: [
      {
        id: "company_1",
        type: "公司",
        title: "蓝海智能",
        summary: "AI 模型",
        companyIntroData: { basicInfo: { CEO: "张三" } },
        sections: {
          投资领域: "AI 模型",
          近期动态: "蓝海智能发布新一代模型平台。",
          观点: "蓝海智能认为企业模型将走向行业化。"
        },
        updatedAt: "2026-01-02T00:00:00.000Z"
      },
      {
        id: "company_2",
        type: "公司",
        title: "深蓝应用",
        summary: "AI 应用",
        companyIntroData: { basicInfo: { CEO: "张三" } },
        sections: {
          投资领域: "AI 应用",
          近期动态: "深蓝应用完成重点客户交付。",
          观点: "深蓝应用强调应用闭环。"
        },
        updatedAt: "2026-01-03T00:00:00.000Z"
      }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({ companyDirectoryPage: 1 }),
    templates: { 公司: {}, 人物: {} },
    companyDirectoryModel,
    personDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 2 },
    { type: "人物", count: 1 },
    { type: "行业", count: 0 },
    { type: "速递", count: 0 }
  ]);
  const people = vm.getFilteredPersonEntries();
  assert.equal(people.length, 1);
  assert.equal(people[0].title, "张三");
  assert.deepEqual(people[0].personProfile.currentCompanies, ["蓝海智能", "深蓝应用"]);
  assert.equal(people[0].evidence.length > 0, true);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "current_role" && fact.status === "accepted"), true);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "opinion" && fact.status === "accepted"), true);
  assert.match(people[0].sections.相关新闻, /蓝海智能：蓝海智能发布新一代模型平台。/);
  assert.match(people[0].sections.相关新闻, /深蓝应用：深蓝应用完成重点客户交付。/);
  assert.match(people[0].sections.发表观点, /蓝海智能：蓝海智能认为企业模型将走向行业化。/);
  assert.deepEqual(vm.getFilteredPersonEntries({ level1: "AI", level2: "应用" }).map((entry) => entry.title), ["张三"]);
  assert.deepEqual(vm.getPersonLevel2Directory("AI").entries.map((entry) => entry.title), ["张三"]);
  assert.deepEqual(vm.getPersonEntryDirectory("AI", "应用").entries.map((entry) => entry.title), ["张三"]);
  assert.equal(vm.countPersonsInLevel2("AI", "模型"), 1);
});

test("wiki directory view model does not derive seeded persons from US company entries", () => {
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }],
    entries: [
      {
        id: "us_company_lama",
        type: "公司",
        title: "Lama AI",
        summary: "US 公司",
        tags: ["US", "US雷达"],
        origin: "us_company_radar",
        channel: "US雷达",
        sourceType: "US公司雷达",
        usCompanyRadar: { source: "us_company_radar", candidateId: "candidate_lama" },
        companyIntroData: { basicInfo: { CEO: "Omri Yacubovich" } },
        sections: {
          投资领域: "AI 模型"
        },
        updatedAt: "2026-07-01T00:00:00.000Z"
      }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({ companyDirectoryPage: 1 }),
    templates: { 公司: {}, 人物: {} },
    companyDirectoryModel,
    personDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 1 },
    { type: "人物", count: 0 },
    { type: "行业", count: 0 },
    { type: "速递", count: 0 }
  ]);
  assert.deepEqual(vm.getFilteredPersonEntries().map((entry) => entry.title), []);
});

test("wiki directory view model still derives seeded persons from ordinary company entries", () => {
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }],
    entries: [
      {
        id: "company_regular",
        type: "公司",
        title: "普通企业",
        summary: "AI 模型",
        companyIntroData: { basicInfo: { CEO: "李四" } },
        sections: { 投资领域: "AI 模型" },
        updatedAt: "2026-01-02T00:00:00.000Z"
      }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({ companyDirectoryPage: 1 }),
    templates: { 公司: {}, 人物: {} },
    companyDirectoryModel,
    personDirectoryModel
  });

  assert.deepEqual(vm.getFilteredPersonEntries().map((entry) => entry.title), ["李四"]);
});
