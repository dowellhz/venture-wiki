const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/wiki-directory-view.js");

test("wiki directory view renders home and company directory markup from view model", () => {
  const view = create({
    viewModel: {
      getHomeDirectoryItems: () => [{ type: "公司", count: 2 }],
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "cards", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: false, companyCount: 2 }),
      getCompanyCardCategories: () => [{ level1: "AI", level2: ["模型", "应用"], count: 2 }],
      getCompanyCardPreviewEntries: () => []
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: (items) => `<nav>${items.map((item) => item.label).join("/")}</nav>`,
    navIcon: () => "<i></i>",
    utilityIcon: () => "<svg></svg>",
    categoryIcon: () => "<svg></svg>"
  });

  const home = view.renderWikiHomeDirectory();
  const company = view.renderCompanyDirectory();

  assert.match(home, /data-wiki-type="公司"/);
  assert.match(company, /data-company-level1="AI"/);
  assert.match(company, /增加公司条目/);
  assert.match(company, />增加公司</);
});

test("wiki directory card renders compact taxonomy names without object placeholders", () => {
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "cards", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: false, companyCount: 0 }),
      getCompanyCardCategories: () => [{
        level1: "AI 与智能化",
        level2: [{ name: "大模型", count: 0 }, { name: "AI 应用", count: 0 }],
        count: 0
      }],
      getCompanyCardPreviewEntries: () => []
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    categoryIcon: () => "<svg></svg>"
  });

  const html = view.renderCompanyDirectory();

  assert.match(html, /大模型 \/ AI 应用/);
  assert.doesNotMatch(html, /\[object Object\]/);
});

test("wiki directory view renders five company previews and more action on card directory", () => {
  const previewEntries = Array.from({ length: 6 }, (_, index) => ({
    id: `entry_${index + 1}`,
    title: `公司${index + 1}`,
    summary: "AI",
    stage: "A轮"
  }));
  let previewLimit = 0;
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "cards", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: false, companyCount: 6 }),
      getCompanyCardCategories: () => [],
      getCompanyCardPreviewEntries: (limit) => {
        previewLimit = limit;
        return previewEntries.slice(0, limit);
      }
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    categoryIcon: () => "<svg></svg>",
    formatCompanyCategoryText: () => "AI",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01"
  });

  const html = view.renderCompanyDirectory();

  assert.equal(previewLimit, 5);
  assert.match(html, /公司列表/);
  assert.match(html, /公司1/);
  assert.match(html, /公司5/);
  assert.doesNotMatch(html, /公司6/);
  assert.match(html, /data-company-directory-list="1"/);
  assert.match(html, />更多</);
});

test("wiki directory view renders root company list as a lightweight shell", () => {
  let localListRead = false;
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: true, companyCount: 246 }),
      getFilteredCompanyEntries: () => {
        localListRead = true;
        return [];
      }
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderCompanyDirectory();

  assert.equal(localListRead, false);
  assert.match(html, /直接列出全部公司条目。/);
  assert.match(html, /class="loading-state"/);
  assert.match(html, /正在加载公司条目/);
  assert.match(html, /<div class="company-list-meta"><\/div>/);
  assert.doesNotMatch(html, /正在加载公司列表/);
  assert.doesNotMatch(html, /直接列出全部公司条目，共 246 个。/);
  assert.doesNotMatch(html, /class="empty">正在加载公司条目/);
  assert.match(html, /class="company-list-report"/);
  assert.match(html, /class="company-pagination"/);
});

test("wiki directory view renders supplied root company list page state", () => {
  const companyPageState = {
    status: "ready",
    page: {
      currentPage: 1,
      totalPages: 25,
      total: 246,
      pageSize: 10,
      pageEntries: [{ id: "company_1", title: "缓存公司", summary: "cached", stage: "A轮" }]
    }
  };
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: true, companyCount: 246 })
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatCompanyCategoryText: () => "AI / 模型",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderCompanyDirectory({ companyPageState });

  assert.match(html, /缓存公司/);
  assert.match(html, /data-entry-title="缓存公司"/);
  assert.match(html, /显示第 1-10 个，共 246 个公司/);
  assert.match(html, /直接列出全部公司条目，共 246 个。/);
  assert.doesNotMatch(html, /正在加载公司列表/);
});

test("wiki directory view omits summary count for local initial company list", () => {
  const companyPageState = {
    status: "ready",
    source: "local-initial",
    page: {
      currentPage: 1,
      totalPages: 1,
      total: 246,
      pageSize: 10,
      pageEntries: [{ id: "company_1", title: "本地公司", summary: "cached", stage: "A轮" }]
    }
  };
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: true, companyCount: 246 })
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatCompanyCategoryText: () => "AI / 模型",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01",
    buildPaginationPages: () => [1]
  });

  const html = view.renderCompanyDirectory({ companyPageState });

  assert.match(html, /本地公司/);
  assert.match(html, /直接列出全部公司条目。/);
  assert.doesNotMatch(html, /直接列出全部公司条目，共 246 个。/);
});

test("wiki directory view renders active company job status next to company title", () => {
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "cards", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: false, companyCount: 0 }),
      getCompanyCardCategories: () => [],
      getCompanyCardPreviewEntries: () => [],
      getTypeActiveJobStatus: (type) => type === "公司" ? {
        jobId: "job_company",
        status: "running",
        entryName: "蓝海智能",
        message: "正在生成公司草稿"
      } : null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    categoryIcon: () => "<svg></svg>"
  });

  const html = view.renderCompanyDirectory();

  assert.match(html, /directory-title-row/);
  assert.match(html, /directory-job-status running/);
  assert.match(html, /「蓝海智能」分析中/);
});

test("wiki directory view keeps company job status on company subdirectories", () => {
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "AI", level2: "模型" }),
      getCompanyEntryDirectory: () => ({ entries: [] }),
      paginateCompanyEntries: () => ({ total: 0, totalPages: 1, currentPage: 1, pageEntries: [] }),
      getCompanyStageFilterOptions: () => [],
      getCompanyCategoryFilterOptions: () => [],
      getCompanyListFilterState: () => ({ stageFilters: new Set(), categoryFilters: new Set(), allStagesActive: true, allCategoriesActive: true }),
      getTypeActiveJobStatus: (type) => type === "公司" ? {
        jobId: "job_company",
        status: "running",
        entryName: "蓝海智能"
      } : null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderCompanyDirectory();

  assert.match(html, /<h2>模型<\/h2>/);
  assert.match(html, /「蓝海智能」分析中/);
});

test("wiki directory view renders paginated company lists and filters", () => {
  let requestedPageSize = 0;
  const view = create({
    viewModel: {
      paginateCompanyEntries: (_entries, options) => {
        requestedPageSize = options.pageSize;
        return {
          total: 17,
          totalPages: 2,
          currentPage: 1,
          pageEntries: [{ id: "entry_1", title: "蓝海智能", summary: "AI", stage: "A轮" }]
        };
      },
      getCompanyStageFilterOptions: () => ["A轮"],
      getCompanyCategoryFilterOptions: () => ["AI"],
      getCompanyListFilterState: () => ({
        stageFilters: new Set(["A轮"]),
        categoryFilters: new Set(),
        allStagesActive: false,
        allCategoriesActive: true
      })
    },
    escapeHtml: (value) => String(value || ""),
    formatCompanyCategoryText: () => "AI / 模型",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderPaginatedCompanyList([], { showStageFilter: true });

  assert.equal(requestedPageSize, 15);
  assert.match(html, /data-company-stage-filter="A轮"/);
  assert.match(html, /data-entry="entry_1"/);
  assert.match(html, /data-company-page="2"/);
  assert.match(html, /显示第 1-15 个，共 17 个公司/);
});

test("wiki directory view renders company page fragment without filters", () => {
  const view = create({
    viewModel: {},
    escapeHtml: (value) => String(value || ""),
    formatCompanyCategoryText: () => "AI / 模型",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderCompanyListPage({
    total: 12,
    totalPages: 2,
    currentPage: 2,
    pageSize: 10,
    pageEntries: [{ id: "entry_2", title: "深蓝应用", summary: "应用", stage: "B轮" }]
  });

  assert.match(html, /显示第 11-12 个，共 12 个公司/);
  assert.match(html, /data-entry="entry_2"/);
  assert.match(html, /data-company-page="1"/);
  assert.doesNotMatch(html, /data-company-stage-filter/);
});

test("wiki directory list page restores server-backed stage and category filters", () => {
  const view = create({
    viewModel: {
      getCompanyDirectoryRouteState: () => ({ level1: "", level2: "", layout: "list", page: 1 }),
      getCompanyLevel1Directory: () => ({ taxonomy: [], isListLayout: true, companyCount: 2 }),
      getCompanyListFilterState: () => ({
        stageFilters: new Set(["B轮"]),
        categoryFilters: new Set(["AI 与智能化"]),
        allStagesActive: false,
        allCategoriesActive: false
      })
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatCompanyCategoryText: () => "AI 与智能化 / 大模型",
    getCompanyCurrentStage: () => "B轮"
  });

  const html = view.renderCompanyDirectory({
    companyPageState: {
      page: {
        total: 1,
        totalPages: 1,
        currentPage: 1,
        pageSize: 10,
        filterOptions: { stages: ["A轮", "B轮"], categories: ["AI 与智能化", "先进制造"] },
        pageEntries: [{ id: "company_1", title: "模型公司", summary: "模型" }]
      }
    }
  });

  assert.match(html, /data-company-stage-filter="B轮" checked/);
  assert.match(html, /data-company-category-filter="AI 与智能化" checked/);
  assert.match(html, /data-company-category-filter="先进制造"/);
  assert.match(html, /data-entry="company_1"/);
});

test("wiki directory view hides remote company rows without display content", () => {
  const view = create({
    viewModel: {
      hasDisplayableCompanyEntryContent: (entry) => Boolean(entry.summary)
    },
    escapeHtml: (value) => String(value || ""),
    formatCompanyCategoryText: () => "AI / 模型",
    getCompanyCurrentStage: (entry) => entry.stage,
    formatEntryIngestTime: () => "2026-01-01"
  });

  const html = view.renderCompanyListPage({
    total: 2,
    totalPages: 1,
    currentPage: 1,
    pageSize: 10,
    pageEntries: [
      { id: "company_empty", title: "空壳公司", stage: "A轮" },
      { id: "company_visible", title: "可见公司", summary: "有业务介绍", stage: "A轮" }
    ]
  });

  assert.doesNotMatch(html, /空壳公司/);
  assert.match(html, /可见公司/);
  assert.match(html, /data-entry="company_visible"/);
});

test("wiki directory view paginates non-company type directories", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({
        entries: [
          { id: "entry_1", title: "第一页报告", status: "已发布", summary: "摘要1" },
          { id: "entry_2", title: "第二页报告", status: "已发布", summary: "摘要2" }
        ]
      }),
      paginateTypeEntries: () => ({
        total: 12,
        totalPages: 2,
        currentPage: 2,
        pageSize: 10,
        pageEntries: [{ id: "entry_2", title: "第二页报告", status: "已发布", summary: "摘要2" }]
      }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-06-25",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /显示第 11-12 个，共 12 个条目/);
  assert.match(html, /data-directory-page="1"/);
  assert.match(html, /data-directory-page="2"/);
  assert.match(html, /第二页报告/);
  assert.doesNotMatch(html, /第一页报告/);
});

test("wiki directory view renders loading state for generic type directory", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-06-25"
  });

  const html = view.renderTypeDirectory("行业", {
    typePageState: { status: "loading", page: null }
  });

  assert.match(html, /正在加载行业条目\.\.\./);
  assert.doesNotMatch(html, /该目录下暂无条目/);
});
