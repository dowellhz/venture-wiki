const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/wiki-directory-view.js");

test("wiki directory view renders person add action", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({
        taxonomy: [{ level1: "AI 与智能化", level2: ["大模型"], count: 1 }],
        personCount: 1
      }),
      getFilteredPersonEntries: () => [],
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /data-add-entry-type="人物"/);
  assert.match(html, /增加人物条目/);
  assert.match(html, />增加人物</);
  assert.doesNotMatch(html, /data-person-level1=/);
  assert.doesNotMatch(html, /AI 与智能化/);
});

test("wiki directory view renders remote published people instead of local seed state", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ personCount: 0 }),
      getFilteredPersonEntries: () => [],
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderTypeDirectory("人物", {
    typePageState: {
      status: "ready",
      source: "remote",
      page: {
        total: 557,
        totalPages: 38,
        currentPage: 1,
        pageSize: 15,
        pageEntries: [{
          id: "person_ada",
          title: "Ada Lovelace",
          status: "已发布",
          currentTitle: "数学家",
          currentCompanies: ["分析机研究"],
          categoryText: "AI 与智能化 / 大模型"
        }]
      }
    }
  });

  assert.match(html, /共 557 个人物条目/);
  assert.match(html, /Ada Lovelace/);
  assert.match(html, /数学家/);
  assert.match(html, /分析机研究/);
  assert.match(html, /person-directory-header/);
  assert.match(html, /data-directory-list-table data-directory-list-layout="person"/);
  assert.match(html, /person-directory-header" data-directory-list-header/);
  assert.match(html, /person-directory-row"[^>]*data-directory-list-row[^>]*data-entry="person_ada"/);
  assert.match(html, /<span>姓名<\/span>[\s\S]*<span>职位<\/span>[\s\S]*<span>公司<\/span>/);
  assert.doesNotMatch(html, /AI 与智能化 \/ 大模型/);
  assert.doesNotMatch(html, />已发布</);
  assert.doesNotMatch(html, /种子人物|暂无人物种子数据/);
});

test("wiki directory view compacts role and company without repeated category or status columns", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ personCount: 1 }),
      getFilteredPersonEntries: () => [{
        id: "person_founder",
        title: "测试人物",
        status: "已发布",
        currentTitle: "创始人兼 CEO",
        currentCompanies: ["测试公司", "第二家公司", "第三家公司"],
        categoryText: "AI 与智能化 / 大模型"
      }]
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /person-directory-row/);
  assert.match(html, /创始人兼 CEO/);
  assert.match(html, /测试公司、第二家公司 等 3 家/);
  assert.match(html, /person-directory-name/);
  assert.doesNotMatch(html, /person-directory-divider|person-directory-summary/);
  assert.doesNotMatch(html, /AI 与智能化 \/ 大模型/);
  assert.doesNotMatch(html, />已发布</);
});

test("wiki directory view keeps missing role and company in separate table columns", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ personCount: 1 }),
      getFilteredPersonEntries: () => [{ id: "person_unknown", title: "待补充人物" }]
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => ""
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /职位待补充/);
  assert.match(html, /公司待补充/);
  assert.doesNotMatch(html, /任职信息待补充/);
});

test("wiki directory view restores legacy person role before showing placeholder", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ personCount: 1 }),
      getFilteredPersonEntries: () => [{
        id: "person_chen",
        title: "陈东坡",
        status: "已发布",
        sections: {
          关联公司: "川土微",
          当前任职: "川土微 · CEO、董事长 · 当前任职"
        }
      }]
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /CEO、董事长/);
  assert.match(html, /川土微/);
  assert.doesNotMatch(html, /任职信息待补充/);
});

test("wiki directory view shows loading instead of empty seeded person copy before hydration", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ taxonomy: [], personCount: 0 }),
      getFilteredPersonEntries: () => [],
      getDirectoryDataLoading: () => true,
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /正在加载人物/);
  assert.match(html, /正在加载人物数据/);
  assert.match(html, /aria-busy="true"/);
  assert.doesNotMatch(html, /暂无人物种子数据/);
  assert.doesNotMatch(html, /共 0 个/);
});

test("wiki directory view renders active person job status next to person title", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({}),
      getPersonLevel1Directory: () => ({ taxonomy: [], personCount: 0 }),
      getFilteredPersonEntries: () => [],
      getTypeActiveJobStatus: (type) => type === "人物" ? {
        jobId: "job_person",
        status: "queued",
        entryName: "张三",
        message: "等待人物入库"
      } : null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /directory-title-row/);
  assert.match(html, /directory-job-status queued/);
  assert.match(html, /「张三」排队中/);
});

test("wiki directory view keeps person job status on person subdirectories", () => {
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({ level1: "AI", level2: "模型" }),
      getPersonEntryDirectory: () => ({ entries: [] }),
      getTypeActiveJobStatus: (type) => type === "人物" ? {
        jobId: "job_person",
        status: "running",
        entryName: "张三"
      } : null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => ""
  });

  const html = view.renderPersonDirectory();

  assert.match(html, /<h2>模型<\/h2>/);
  assert.match(html, /「张三」分析中/);
});

test("wiki directory view paginates person lists with fifteen items", () => {
  let requestedPageSize = 0;
  const view = create({
    viewModel: {
      getPersonDirectoryRouteState: () => ({ level1: "AI 与智能化", level2: "大模型" }),
      getFilteredPersonEntries: () => [
        { id: "person_1", title: "张三", status: "已发布", summary: "张三现任测试公司 CEO。", personProfile: { currentTitle: "CEO", currentCompanies: ["测试公司"] } }
      ],
      paginateTypeEntries: (entries, options = {}) => {
        requestedPageSize = options.pageSize;
        return {
          total: 16,
          totalPages: 2,
          currentPage: 1,
          pageSize: options.pageSize,
          pageEntries: entries
        };
      }
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    buildPaginationPages: () => [1, 2]
  });

  const html = view.renderPersonDirectory();

  assert.equal(requestedPageSize, 15);
  assert.doesNotMatch(html, />人物列表</);
  assert.doesNotMatch(html, /显示第 1-15 个，共 16 个人物/);
  assert.match(html, /company-list-company/);
  assert.match(html, /company-inline-icon/);
  assert.match(html, /测试公司/);
  assert.match(html, /data-directory-page="2"/);
});

test("wiki directory view renders weekly financing subscription action", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      paginateTypeEntries: () => ({ total: 0, totalPages: 1, currentPage: 1, pageSize: 10, pageEntries: [] }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("速递");

  assert.match(html, /directory-article directory-type-weekly/);
  assert.match(html, /id="weeklyFinancingSubscribeEmailInput"/);
  assert.match(html, /data-weekly-financing-subscribe/);
  assert.match(html, />订阅<\/button>/);
  assert.doesNotMatch(html, /增加速递/);
});

test("weekly financing directory uses the shared clickable list table", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [{ id: "brief_1", title: "本周融资速递", status: "已发布", summary: "摘要" }] }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-07-21"
  });

  const html = view.renderTypeDirectory("速递");

  assert.match(html, /data-directory-list-table data-directory-list-layout="standard"/);
  assert.match(html, /data-directory-list-header[^>]*>[\s\S]*标题[\s\S]*状态[\s\S]*类型[\s\S]*摘要[\s\S]*更新时间/);
  assert.match(html, /data-directory-list-row[^>]*data-entry="brief_1"/);
});

test("weekly financing directory renders every radar company ingest status", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      paginateTypeEntries: () => ({ total: 0, totalPages: 1, currentPage: 1, pageSize: 10, pageEntries: [] }),
      getTypeActiveJobStatuses: (type) => type === "速递" ? [
        { jobId: "job_1", status: "running", entryName: "Meshy", message: "正在分析" },
        { jobId: "job_2", status: "queued", entryName: "Acme", message: "等待执行" }
      ] : []
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("速递");

  assert.match(html, /「Meshy」「Acme」分析中/);
  assert.match(html, /正在入库的企业/);
});
