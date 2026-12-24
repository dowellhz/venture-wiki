const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/wiki-directory-view.js");

test("wiki directory view renders active industry job status next to title", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeActiveJobStatus: () => ({
        jobId: "job_industry",
        status: "running",
        entryName: "AI 存储",
        message: "正在生成行业研究报告",
        companyResearchGroupLabel: "产品业务",
        companyResearchGroupSummary: "1/6"
      })
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /directory-title-row/);
  assert.match(html, /directory-job-status running/);
  assert.match(html, /「AI 存储」分析中 · 产品业务 1\/6/);
});

test("wiki directory view labels concurrent paper analysis jobs as papers", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeActiveJobStatuses: () => [
        { jobId: "paper_1", jobType: "industry-paper-analysis", status: "running" },
        { jobId: "paper_2", jobType: "industry-paper-analysis", status: "queued" }
      ]
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /2 篇论文分析中/);
  assert.doesNotMatch(html, /家企业分析中/);
});

test("wiki directory view shows the concrete industry research task name", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeActiveJobStatuses: () => [{
        jobId: "research_1",
        jobType: "industry-research",
        status: "running",
        entryName: "具身智能行业研究"
      }]
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /「具身智能行业研究」分析中/);
  assert.doesNotMatch(html, /1 个研究任务分析中/);
});

test("wiki directory view renders industry report relation graph on industry list", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({
        entries: [{ id: "entry_1", title: "3D打印机行业研究", status: "已发布", summary: "摘要" }]
      }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-06-25"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /文章关系图/);
  assert.match(html, /data-add-entry-type="行业"[\s\S]*data-add-paper-analysis/);
  assert.match(html, /data-add-entry-type="行业" aria-label="增加研究报告"[\s\S]*<span>研究报告<\/span>/);
  assert.doesNotMatch(html, /<span>增加行业<\/span>/);
  assert.match(html, /论文解读/);
  assert.match(html, /data-add-prospectus-analysis/);
  assert.match(html, /招股书解读/);
  assert.match(html, /关联强度/);
  assert.match(html, /更新时间/);
  assert.match(html, /企业分类/);
  assert.match(html, /data-research-graph-url="\/api\/research-graph\/industry\?limit=80&amp;edgeLimit=160"|data-research-graph-url="\/api\/research-graph\/industry\?limit=80&edgeLimit=160"/);
  assert.match(html, /data-research-graph-candidates="\/api\/research-graph\/knowledge-candidates\?limit=12"/);
  assert.match(html, /data-entry="entry_1"/);
  assert.match(html, /data-directory-list-table data-directory-list-layout="standard"/);
  assert.match(html, /data-directory-list-header[^>]*>[\s\S]*标题[\s\S]*状态[\s\S]*类型[\s\S]*摘要[\s\S]*更新时间/);
  assert.match(html, /data-directory-list-row[^>]*data-entry="entry_1"/);
  assert(html.indexOf("company-list-report") < html.indexOf("文章关系图"));
});

test("wiki directory view renders fifteen industry entries per fallback page", () => {
  const entries = Array.from({ length: 16 }, (_, index) => ({
    id: `industry_${index + 1}`,
    title: `行业条目${index + 1}`,
    status: "已发布",
    summary: "摘要"
  }));
  let requestedPageSize = 0;
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({ entries }),
      paginateTypeEntries: (items, options) => {
        requestedPageSize = options.pageSize;
        return {
          pageEntries: items.slice(0, options.pageSize),
          total: items.length,
          currentPage: 1,
          totalPages: Math.ceil(items.length / options.pageSize),
          pageSize: options.pageSize
        };
      },
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>"
  });

  const html = view.renderTypeDirectory("行业");

  assert.equal(requestedPageSize, 15);
  assert.equal((html.match(/class="company-list-row directory-entry-row"/g) || []).length, 15);
  assert.doesNotMatch(html, /data-entry="industry_16"/);
});

test("wiki directory view labels paper analysis reports", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({
        entries: [{
          id: "entry_paper",
          title: "A Useful Paper",
          status: "已发布",
          summary: "摘要",
          researchTemplate: "paper_analysis"
        }]
      }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-07-10"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /<span class="company-list-category">论文解读<\/span>/);
});

test("wiki directory view renders industry content tabs with company category cards", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({
        entries: [{ id: "paper", title: "论文 A", status: "已发布", summary: "摘要", contentType: "paper_analysis" }],
        contentType: "paper_analysis",
        contentCategories: [
          { key: "research_report", label: "研究报告", description: "行业概览、技术与商业研究", count: 0 },
          { key: "paper_analysis", label: "论文解读", description: "论文原文、方法与行业价值解读", count: 0 }
        ]
      }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-07-14"
  });

  const html = view.renderTypeDirectory("行业", {
    typePageState: {
      status: "success",
      page: {
        pageEntries: [{ id: "paper", title: "论文 A", status: "已发布", summary: "摘要", contentType: "paper_analysis" }],
        total: 1,
        currentPage: 1,
        totalPages: 1,
        pageSize: 10,
        contentTypeCounts: { paper_analysis: 3, research_report: 7 }
      }
    }
  });

  assert.match(html, /role="group"[^>]+aria-label="行业内容分类"/);
  assert.match(html, /directory-card yahoo-directory-card active[^>]+data-industry-content-type="paper_analysis"/);
  assert.match(html, /data-industry-content-type="research_report"/);
  assert.match(html, /研究报告[\s\S]*<strong>7<\/strong>[\s\S]*论文解读[\s\S]*<strong>3<\/strong>/);
});

test("wiki directory view renders research graph filter notice", () => {
  const view = create({
    viewModel: {
      getTypeDirectory: () => ({
        entries: [{ id: "entry_1", title: "LWAM 行业研究", status: "已发布", summary: "摘要" }],
        totalCount: 3,
        graphFilter: { label: "Latent World Action Model", key: "latentworldactionmodel" }
      }),
      paginateTypeEntries: (entries) => ({
        total: entries.length,
        totalPages: 1,
        currentPage: 1,
        pageSize: 10,
        pageEntries: entries
      }),
      getTypeActiveJobStatus: () => null
    },
    escapeHtml: (value) => String(value || ""),
    renderBreadcrumb: () => "",
    utilityIcon: () => "<svg></svg>",
    formatEntryIngestTime: () => "2026-06-25"
  });

  const html = view.renderTypeDirectory("行业");

  assert.match(html, /共 1 个匹配条目，行业总数 3 个/);
  assert.match(html, /已筛选：Latent World Action Model/);
  assert.match(html, /data-clear-research-graph-filter="1"/);
});
