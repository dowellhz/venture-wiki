const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/wiki-directory-company-list-view.js");

test("company list view renders canonical filters and page rows", () => {
  const view = create({
    viewModel: {
      getCompanyStageFilterOptions: () => ["A轮"],
      groupCompanyStageFilterOptions: () => [{ key: "early", label: "早期", stages: ["A轮"] }],
      getCompanyCategoryFilterOptions: () => ["AI"],
      getCompanyListFilterState: () => ({
        allStagesActive: false,
        allCategoriesActive: false,
        stageFilters: new Set(["A轮"]),
        categoryFilters: new Set(["AI"])
      }),
      hasDisplayableCompanyEntryContent: () => true
    },
    escapeHtml: (value) => String(value || ""),
    formatEntryIngestTime: () => "2026-07-13",
    formatCompanyCategoryText: () => "AI",
    getCompanyCurrentStage: () => "A轮",
    buildPaginationPages: () => [1, 2]
  });
  const entries = [{ id: "company_1", title: "测试公司", summary: "企业摘要" }];

  const filters = view.renderCompanyListFilters(entries);
  const page = view.renderCompanyListPage({
    currentPage: 1,
    totalPages: 2,
    total: 11,
    pageSize: 10,
    pageEntries: entries
  });

  assert.match(filters, /data-company-stage-filter="__group__:early" checked/);
  assert.match(filters, />早期</);
  assert.doesNotMatch(filters, /data-company-stage-filter="A轮"/);
  assert.match(filters, /data-company-category-filter="AI" checked/);
  assert.match(page, /测试公司/);
  assert.match(page, /class="company-list-report" data-directory-list-table data-directory-list-layout="standard"/);
  assert.doesNotMatch(page, /data-company-directory-list/);
  assert.match(page, /company-directory-header" data-directory-list-header/);
  assert.match(page, /<span>公司<\/span><span>阶段<\/span><span>投资领域<\/span><span>简介<\/span><span>更新时间<\/span>/);
  assert.match(page, /class="company-list-row"[^>]*data-directory-list-row[^>]*data-company-directory-row/);
  assert.match(page, /aria-label="打开测试公司条目"/);
  assert.doesNotMatch(page, /title="打开测试公司条目"/);
  assert.match(page, /显示第 1-10 个，共 11 个公司/);
  assert.match(page, /data-company-page="2"/);
});
