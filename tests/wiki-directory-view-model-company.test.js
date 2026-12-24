const assert = require("node:assert/strict");
const test = require("node:test");

global.window = {};
global.window.WikiCompanyInvestmentCategoryMatcher = require("../shared/company-investment-category-matcher.js");
require("../frontend/company-directory-model.js");
const companyDirectoryModel = global.window.WikiCompanyDirectoryModel.create({
  parseTimestampMs: (value) => Date.parse(value || "") || 0,
  resolveEntryIngestedAt: (entry) => entry.ingestedAt || entry.updatedAt || "",
  formatDisplayTimestamp: (value) => value || "",
  formatCompanyAliases: (entry) => entry.companyAliases || "",
  investmentFieldTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }]
});
const { create } = require("../frontend/wiki-directory-view-model.js");

test("company directory model infers medical category from business aliases", () => {
  const categories = companyDirectoryModel.getCompanyInvestmentCategories({
    id: "entry_bio",
    type: "公司",
    title: "Nura Bio",
    summary: "Nura Bio是一家临床阶段生物制药公司，专注于开发神经保护性小分子疗法。",
    sections: {}
  }, [{ level1: "医疗健康", level2: ["创新药", "医疗器械", "AI 医疗"] }]);

  assert.deepEqual(categories, [{ level1: "医疗健康", level2: "创新药" }]);
});

test("wiki directory view model filters and paginates company directory data", () => {
  let ui = {
    companyDirectoryPage: 2,
    companyDirectoryLayout: "list",
    companyDirectoryStageFilters: new Set(["A轮"]),
    companyDirectoryCategoryFilters: new Set(["AI"])
  };
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型", "应用"] }],
    entries: [
      { id: "entry_1", type: "公司", title: "A公司", summary: "模型", sections: { 投资领域: "AI 模型" }, stage: "A轮" },
      { id: "entry_2", type: "公司", title: "B公司", summary: "应用", sections: { 投资领域: "AI 应用" }, stage: "A轮" },
      { id: "entry_3", type: "公司", title: "C公司", summary: "应用", sections: { 投资领域: "AI 应用" }, stage: "B轮" }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    companyDirectoryModel,
    getCompanyCurrentStage: (entry) => entry.stage || "",
    getCompanyEntryLevel1Categories: () => ["AI"]
  });

  assert.equal(vm.getCompanyLevel1Directory().companyCount, 3);
  assert.deepEqual(vm.getCompanyCardCategories().map((item) => [item.level1, item.count]), [["AI", 3]]);
  assert.deepEqual(vm.getCompanyLevel2Directory("AI").entries.map((entry) => entry.id), ["entry_1", "entry_2", "entry_3"]);
  assert.deepEqual(vm.getCompanyEntryDirectory("AI", "应用").entries.map((entry) => entry.id), ["entry_2", "entry_3"]);
  const filtered = vm.filterCompanyEntriesByListFilters(state.entries);
  assert.deepEqual(filtered.map((entry) => entry.id), ["entry_1", "entry_2"]);
  const page = vm.paginateCompanyEntries(filtered, { pageSize: 1 });
  assert.equal(page.currentPage, 2);
  assert.deepEqual(page.pageEntries.map((entry) => entry.id), ["entry_2"]);

  vm.setCompanyStageFilter("__all__", true);
  assert.equal(ui.companyDirectoryStageFilters.size, 0);
  assert.equal(ui.companyDirectoryPage, 1);

  vm.setCompanyCategoryFilter("AI", false);
  assert.equal(ui.companyDirectoryCategoryFilters.size, 0);

  vm.setCompanyDirectoryPage(3);
  assert.equal(ui.companyDirectoryPage, 3);
});

test("company directory model accepts compact taxonomy summaries without stringifying objects", () => {
  const taxonomy = companyDirectoryModel.getCompanyTaxonomy({
    companyTaxonomy: [{
      level1: "AI",
      count: 2,
      level2: [{ name: "模型", count: 1 }, { name: "应用", count: 1 }]
    }]
  });

  assert.deepEqual(taxonomy, [{
    level1: "AI",
    level2: ["模型", "应用"],
    count: 2,
    level2Counts: { 模型: 1, 应用: 1 }
  }]);
  assert.doesNotMatch(taxonomy[0].level2.join(" / "), /\[object Object\]/);
});

test("wiki directory view model uses backend company counts before entries are loaded", () => {
  const state = {
    counts: { byType: { 公司: 534 } },
    companyTaxonomy: [{
      level1: "量子科技",
      count: 6,
      level2: [{ name: "量子计算", count: 6 }, { name: "量子通信与安全", count: 0 }]
    }],
    entries: []
  };
  const quantumDirectoryModel = global.window.WikiCompanyDirectoryModel.create({
    investmentFieldTaxonomy: [{ level1: "量子科技", level2: ["量子计算", "量子通信与安全"] }]
  });
  const vm = create({
    getState: () => state,
    getUiState: () => ({}),
    companyDirectoryModel: quantumDirectoryModel
  });

  assert.equal(vm.getCompanyLevel1Directory().companyCount, 534);
  assert.deepEqual(vm.getCompanyCardCategories().map((item) => [item.level1, item.count]), [["量子科技", 6]]);
  assert.equal(quantumDirectoryModel.countCompaniesInLevel2(state, "量子科技", "量子计算"), 6);
});

test("wiki directory view model returns current company page", () => {
  const vm = create({
    getState: () => ({
      entries: Array.from({ length: 12 }, (_, index) => ({
        id: `entry_${index + 1}`,
        type: "公司",
        title: `公司${index + 1}`,
        summary: `公司${index + 1} 的业务简介`,
        updatedAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`
      }))
    }),
    getUiState: () => ({ companyDirectoryPage: 2 }),
    templates: { 公司: {} },
    companyDirectoryModel
  });

  const page = vm.getCurrentCompanyPage({ pageSize: 10 });

  assert.equal(page.currentPage, 2);
  assert.equal(page.total, 12);
  assert.equal(page.pageEntries.length, 2);
});

test("wiki directory view model defaults company directory route to list layout", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({}),
    templates: { 公司: {} },
    companyDirectoryModel
  });

  assert.deepEqual(vm.getCompanyDirectoryRouteState(), {
    level1: "",
    level2: "",
    layout: "list",
    page: 1,
    stageFilters: [],
    categoryFilters: []
  });
  assert.equal(vm.getCompanyLevel1Directory().isListLayout, true);
});

test("wiki directory view model caches company page source between page changes", () => {
  let calls = 0;
  let ui = { companyDirectoryPage: 1 };
  const state = { entries: [{ id: "entry_1", type: "公司", title: "蓝海智能" }] };
  const vm = create({
    getState: () => state,
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    templates: { 公司: {} },
    companyDirectoryModel: {
      ...companyDirectoryModel,
      getFilteredCompanyEntries: (input) => {
        calls += 1;
        return companyDirectoryModel.getFilteredCompanyEntries(input);
      }
    }
  });

  vm.getCurrentCompanyPage({ pageSize: 1 });
  ui = { ...ui, companyDirectoryPage: 1 };
  vm.getCurrentCompanyPage({ pageSize: 1 });

  assert.equal(calls, 1);
  vm.invalidateCompanyDirectoryCache();
  vm.getCurrentCompanyPage({ pageSize: 1 });
  assert.equal(calls, 2);
});

test("wiki directory view model stores remote company pages by route", () => {
  let ui = { companyDirectoryLayout: "list", companyDirectoryPage: 1 };
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ui,
    templates: { 公司: {} },
    companyDirectoryModel
  });

  vm.setRemoteCompanyPage({ layout: "list", page: 1, pageSize: 10 }, { pageEntries: [{ title: "第一页" }] });
  assert.equal(vm.getRemoteCompanyPage({ pageSize: 10 }).pageEntries[0].title, "第一页");

  ui = { ...ui, companyDirectoryPage: 2 };
  assert.equal(vm.getRemoteCompanyPage({ pageSize: 10 }), null);
  assert.equal(vm.getRemoteCompanyPage({ pageSize: 10, route: { layout: "list", page: 1 } }).pageEntries[0].title, "第一页");
});

test("company directory model derives category text and current stage", () => {
  const entry = {
    type: "公司",
    title: "蓝海智能",
    summary: "完成 A 轮后推进 B+轮融资，聚焦 AI 应用。",
    sections: { 投资领域: "AI 应用" }
  };

  assert.equal(companyDirectoryModel.formatCompanyCategoryText(entry, [{ level1: "AI", level2: ["应用"] }]), "AI / 应用");
  assert.deepEqual(companyDirectoryModel.getCompanyEntryLevel1Categories(entry, [{ level1: "AI", level2: ["应用"] }]), ["AI"]);
  assert.equal(companyDirectoryModel.getCompanyCurrentStage(entry), "B+轮");
});

test("company directory model renders the server category projection instead of stale entry inference", () => {
  const entry = {
    type: "公司",
    title: "今日宜休",
    categoryText: "消费与零售 / 消费电子",
    summary: "一家通过 AI 大模型与传感器技术开发睡眠智能硬件的公司。",
    sections: { 投资领域: "AI 与智能化：大模型；半导体与硬件：传感器" }
  };

  assert.equal(
    companyDirectoryModel.formatCompanyCategoryText(entry, [{
      level1: "AI 与智能化",
      level2: ["大模型"]
    }, {
      level1: "半导体与硬件",
      level2: ["传感器"]
    }, {
      level1: "消费与零售",
      level2: ["消费电子"]
    }]),
    "消费与零售 / 消费电子"
  );
});

test("company directory model displays the stored investment field before the directory classification", () => {
  const entry = {
    type: "公司",
    title: "Magnendo",
    investmentFieldText: "医疗健康：医疗器械",
    categoryText: "其他 / 未明确领域"
  };

  assert.equal(
    companyDirectoryModel.formatCompanyCategoryText(entry, []),
    "医疗健康：医疗器械"
  );
});
