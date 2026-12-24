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

test("wiki directory view model derives home and type directory data", () => {
  let state = {
    entries: [
      { id: "entry_1", type: "公司", title: "蓝海智能", summary: "AI 模型", ingestedAt: "2026-01-02T00:00:00.000Z" },
      { id: "entry_2", type: "行业", title: "具身智能", summary: "机器人", ingestedAt: "2026-01-03T00:00:00.000Z" },
      { id: "entry_3", type: "行业", title: "AI 存储", summary: "数据中心", ingestedAt: "2026-01-01T00:00:00.000Z" },
      { id: "entry_4", type: "速递", title: "本周投融资速递", summary: "周报", ingestedAt: "2026-01-04T00:00:00.000Z" }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({}),
    templates: { 公司: {}, 行业: {}, 速递: {} },
    companyDirectoryModel,
    getSearchQuery: () => "智能"
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 1 },
    { type: "人物", count: 0 },
    { type: "行业", count: 2 },
    { type: "速递", count: 1 }
  ]);
  assert.deepEqual(vm.getTypeDirectory("行业").entries.map((entry) => entry.id), ["entry_2"]);
});

test("wiki directory view model builds remote person category route", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({
      directoryPage: 3,
      directoryLevel1: "AI 与智能化",
      directoryLevel2: "大模型"
    }),
    templates: { 人物: {} },
    companyDirectoryModel,
    personDirectoryModel
  });

  assert.deepEqual(vm.getTypeDirectoryRouteState("人物"), {
    type: "人物",
    page: 3,
    pageSize: 15,
    level1: "AI 与智能化",
    level2: "大模型",
    graphNodeType: "",
    graphKey: "",
    graphLabel: "",
    contentType: ""
  });
});

test("wiki directory view model builds a fifteen-item industry route", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({ directoryPage: 2 }),
    templates: { 行业: {} },
    companyDirectoryModel
  });

  assert.equal(vm.getTypeDirectoryRouteState("行业").pageSize, 15);
  assert.equal(vm.getTypeDirectoryRouteState("速递").pageSize, 10);
});

test("wiki directory view model hides empty policy and internal project directories", () => {
  const vm = create({
    getState: () => ({ entries: [{ id: "entry_1", type: "公司", title: "蓝海智能", summary: "AI 公司" }] }),
    getUiState: () => ({}),
    templates: { 公司: {}, 行业: {}, 速递: {}, 人物: {}, 政策法规: {}, 内部项目: {} },
    companyDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 1 },
    { type: "人物", count: 0 },
    { type: "行业", count: 0 },
    { type: "速递", count: 0 }
  ]);
});

test("wiki directory view model hides company shell entries without display content", () => {
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型"] }],
    entries: [
      {
        id: "company_shell",
        type: "公司",
        title: "空壳公司",
        status: "已发布",
        sections: { 投资领域: "AI 模型", 公司阶段: "A轮" }
      },
      {
        id: "company_visible",
        type: "公司",
        title: "可见公司",
        summary: "可见公司提供 AI 模型服务。",
        sections: { 投资领域: "AI 模型" }
      }
    ]
  };
  const vm = create({
    getState: () => state,
    getUiState: () => ({}),
    templates: { 公司: {} },
    companyDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 1 },
    { type: "人物", count: 0 },
    { type: "行业", count: 0 },
    { type: "速递", count: 0 }
  ]);
  assert.deepEqual(vm.getFilteredCompanyEntries().map((entry) => entry.id), ["company_visible"]);
  assert.equal(vm.getCompanyLevel1Directory().companyCount, 1);
  assert.equal(vm.countCompaniesInLevel1("AI"), 1);
});

test("wiki directory view model keeps core directories before templates hydrate", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({}),
    templates: {},
    companyDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems().map((item) => item.type), ["公司", "人物", "行业", "速递"]);
});

test("wiki directory view model uses backend type counts on directory home", () => {
  const vm = create({
    getState: () => ({
      counts: { byType: { 公司: 1, 行业: 1, 速递: 3 } },
      entries: [{ id: "brief_1", type: "速递", title: "本周速递" }]
    }),
    getUiState: () => ({}),
    templates: { 公司: {}, 行业: {}, 速递: {} },
    companyDirectoryModel
  });

  assert.deepEqual(vm.getHomeDirectoryItems(), [
    { type: "公司", count: 1 },
    { type: "人物", count: 0 },
    { type: "行业", count: 1 },
    { type: "速递", count: 3 }
  ]);
});

test("wiki directory view model stores remote generic type pages by route", () => {
  let ui = { wikiDirectoryType: "速递", directoryPage: 1 };
  const vm = create({
    getState: () => ({ entries: [{ id: "brief_1", type: "速递", title: "旧速递" }] }),
    getUiState: () => ui,
    templates: { 速递: {} },
    companyDirectoryModel
  });

  vm.setRemoteTypePage("速递", { type: "速递", page: 1, pageSize: 10 }, {
    pageEntries: [
      { id: "brief_1", title: "速递一" },
      { id: "brief_2", title: "速递二" },
      { id: "brief_3", title: "速递三" }
    ],
    total: 3,
    currentPage: 1,
    totalPages: 1,
    pageSize: 10
  });

  assert.equal(vm.getRemoteTypePage("速递", { pageSize: 10 }).pageEntries.length, 3);
  ui = { ...ui, directoryPage: 2 };
  assert.equal(vm.getRemoteTypePage("速递", { pageSize: 10 }), null);
  assert.equal(vm.getRemoteTypePage("速递", { pageSize: 10, route: { type: "速递", page: 1 } }).pageEntries.length, 3);
});

test("wiki directory view model derives active type job status from ui summary", () => {
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ({
      jobSummary: {
        activeJobs: [{
          jobId: "job_industry",
          type: "ingest-materials",
          status: "running",
          payload: { entryType: "行业", entryName: "AI 存储" },
          progress: {
            stage: "industry-research",
            message: "正在生成行业研究报告",
            companyResearchGroup: "business",
            companyResearchGroupLabel: "产品业务",
            companyResearchGroupStatus: "planned",
            companyResearchGroupSummary: "1/6"
          }
        }]
      }
    }),
    templates: { 行业: {} },
    companyDirectoryModel
  });

  assert.deepEqual(vm.getTypeActiveJobStatus("行业"), {
    jobId: "job_industry",
    jobType: "ingest-materials",
    status: "running",
    entryName: "AI 存储",
    message: "正在生成行业研究报告",
    stage: "industry-research",
    companyResearchGroup: "business",
    companyResearchGroupLabel: "产品业务",
    companyResearchGroupStatus: "planned",
    companyResearchGroupSummary: "1/6",
    updatedAt: ""
  });
  assert.equal(vm.getTypeActiveJobStatus("公司"), null);
});

test("wiki directory view model pagination does not overwrite the remote route page", () => {
  let ui = { companyDirectoryPage: 3 };
  const vm = create({
    getState: () => ({ entries: [] }),
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    companyDirectoryModel
  });

  const page = vm.paginateTypeEntries([
    { id: "entry_1" },
    { id: "entry_2" },
    { id: "entry_3" }
  ], { pageSize: 2 });

  assert.equal(page.currentPage, 2);
  assert.deepEqual(page.pageEntries.map((entry) => entry.id), ["entry_3"]);
  assert.equal(ui.companyDirectoryPage, 3);
});

test("wiki directory view model does not infer industry graph matches from entry text", () => {
  const vm = create({
    getState: () => ({
      entries: [
        { id: "entry_lwam", type: "行业", title: "Latent World Action Model 行业研究", summary: "隐式世界模型" },
        { id: "entry_storage", type: "行业", title: "AI 存储行业研究", summary: "QLC NAND" }
      ]
    }),
    getUiState: () => ({
      researchGraphFilter: { nodeType: "technology", key: "latent world action model", label: "Latent World Action Model" }
    }),
    templates: { 行业: {} },
    companyDirectoryModel
  });

  const directory = vm.getTypeDirectory("行业");
  assert.equal(directory.totalCount, 2);
  assert.equal(directory.count, 0);
  assert.equal(directory.graphFilter.label, "Latent World Action Model");
  assert.deepEqual(directory.entries, []);
});
