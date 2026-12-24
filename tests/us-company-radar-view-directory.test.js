const test = require("node:test");
const assert = require("node:assert/strict");
const { renderUsCompanyDirectoryView } = require("../frontend/us-company/view.js");

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

test("overseas company directory renders generated companies like company rows", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      candidates: [
        { id: "raw", nameEn: "Raw Discovery", status: "discovered" },
        {
          id: "generated",
          nameEn: "Acme AI",
          status: "published_new",
          oneLinerZh: "Acme AI 是一家美国创业公司。",
          fundingRound: "seed",
          fundingAmount: "$12M",
          categoryText: "AI 与智能化",
          publishedEntryId: "entry_acme_ai",
          updatedAt: "2026-06-30"
        }
      ]
    }
  });

  assert.match(root.innerHTML, /wiki-article directory-article/);
  assert.match(root.innerHTML, /<strong>海外<\/strong>/);
  assert.match(root.innerHTML, /<h2>海外<\/h2>/);
  assert.match(root.innerHTML, /正式条目的海外公司/);
  assert.match(root.innerHTML, /company-list-report/);
  assert.match(root.innerHTML, /data-directory-list-table data-directory-list-layout="standard"/);
  assert.match(root.innerHTML, /data-directory-list-header[^>]*>[\s\S]*公司[\s\S]*阶段[\s\S]*投资领域[\s\S]*简介[\s\S]*更新时间/);
  assert.match(root.innerHTML, /data-directory-list-row[^>]*data-us-company="entry_acme_ai"/);
  assert.doesNotMatch(root.innerHTML, /us-company-list-row/);
  assert.match(root.innerHTML, /company-pagination/);
  assert.match(root.innerHTML, /data-us-company="entry_acme_ai"/);
  assert.doesNotMatch(root.innerHTML, /data-entry="entry_acme_ai"/);
  assert.match(root.innerHTML, /Acme AI/);
  assert.match(root.innerHTML, /AI 与智能化/);
  assert.doesNotMatch(root.innerHTML, /seed · \$12M/);
  assert.doesNotMatch(root.innerHTML, /Raw Discovery/);
});

test("US company directory list displays normalized category text", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      directoryItems: [{
        id: "entry:xcures",
        nameEn: "XCures",
        status: "published_new",
        categoryText: "医疗健康",
        publishedUsCompanyId: "us_xcures",
        updatedAt: "2026-07-01"
      }]
    }
  });

  assert.match(root.innerHTML, /医疗健康/);
  assert.doesNotMatch(root.innerHTML, /人工智能、临床数据管理/);
});

test("US company directory list displays the confirmed taxonomy child", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      directoryItems: [{
        id: "entry:antares",
        nameEn: "Antares",
        status: "published_new",
        categoryText: "其他",
        investmentFieldText: "其他 / 未明确领域",
        publishedUsCompanyId: "us_antares",
        updatedAt: "2026-07-28"
      }]
    }
  });

  assert.match(root.innerHTML, /其他 \/ 未明确领域/);
  assert.doesNotMatch(root.innerHTML, /核能/);
});

test("US company directory renders every active ingest next to the title", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      directoryItems: [],
      candidates: [
        { id: "meshy", nameEn: "Meshy", ingestStatus: "running" },
        { id: "acme", nameEn: "Acme", ingestStatus: "queued" },
        { id: "done", nameEn: "Done", ingestStatus: "completed" }
      ]
    }
  });

  assert.match(root.innerHTML, /directory-title-row/);
  assert.match(root.innerHTML, /「Acme」「Meshy」分析中|「Meshy」「Acme」分析中/);
  assert.match(root.innerHTML, /正在入库的企业/);
  assert.doesNotMatch(root.innerHTML, />Done</);
});

test("US company directory empty list uses loading-friendly copy", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: null
  });

  assert.match(root.innerHTML, /正在加载海外公司/);
  assert.doesNotMatch(root.innerHTML, /如果长时间为空/);
  assert.doesNotMatch(root.innerHTML, /暂无 US 公司条目/);
});

test("US company directory empty card view uses loading-friendly copy", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "cards",
    status: null
  });

  assert.match(root.innerHTML, /正在加载海外公司/);
  assert.doesNotMatch(root.innerHTML, /暂无 US 公司条目/);
});

test("US company directory list keeps current page in rendered state", () => {
  const root = { innerHTML: "" };
  const directoryItems = Array.from({ length: 17 }, (_, index) => ({
    id: `entry:item_${index + 1}`,
    nameEn: `US Company ${index + 1}`,
    status: "published_new",
    publishedUsCompanyId: `us_company_${index + 1}`,
    updatedAt: "2026-07-01"
  }));
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    directoryPage: 2,
    status: { directoryItems }
  });

  assert.match(root.innerHTML, /显示第 16-17 个，共 17 个公司/);
  assert.match(root.innerHTML, /data-us-company="us_company_16"/);
  assert.doesNotMatch(root.innerHTML, /data-us-company="us_company_1"/);
  assert.match(root.innerHTML, /data-us-company-page="2" class="active"/);
});

test("US company directory renders server-paged list without local re-pagination", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    directoryPage: 2,
    status: {
      directoryServerPaged: true,
      directoryTotal: 12,
      directoryPagination: { page: 2, pageSize: 10, pageCount: 2 },
      directoryItems: [
        {
          id: "entry:item_11",
          nameEn: "US Company 11",
          status: "published_new",
          publishedUsCompanyId: "us_company_11",
          updatedAt: "2026-07-01"
        },
        {
          id: "entry:item_12",
          nameEn: "US Company 12",
          status: "published_new",
          publishedUsCompanyId: "us_company_12",
          updatedAt: "2026-07-01"
        }
      ]
    }
  });

  assert.match(root.innerHTML, /共 12 个/);
  assert.match(root.innerHTML, /显示第 11-12 个，共 12 个公司/);
  assert.match(root.innerHTML, /data-us-company="us_company_11"/);
  assert.match(root.innerHTML, /data-us-company-page="2" class="active"/);
  assert.doesNotMatch(root.innerHTML, /显示第 0-0 个/);
});

test("US company directory prefers dedicated directory state over radar candidates", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      candidates: [{
        id: "radar:stale",
        nameEn: "Stale Radar Company",
        status: "published_new",
        publishedUsCompanyId: "us_stale"
      }]
    },
    directoryStatus: {
      directoryServerPaged: true,
      directoryTotal: 1,
      directoryPagination: { page: 1, pageSize: 15, pageCount: 1 },
      directoryItems: [{
        id: "entry:latest",
        nameEn: "Latest Updated Company",
        status: "published_new",
        publishedUsCompanyId: "us_latest",
        updatedAt: "2026-07-21"
      }]
    }
  });

  assert.match(root.innerHTML, /Latest Updated Company/);
  assert.doesNotMatch(root.innerHTML, /Stale Radar Company/);
  assert.match(root.innerHTML, /显示第 1-1 个，共 1 个公司/);
});

test("US company directory defaults to list directory with card toggle", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    utilityIcon: (name) => `<svg data-utility-icon="${escapeHtml(name)}"></svg>`,
    showSettings: true,
    status: {
      directoryItems: [{
        id: "entry:apps",
        nameEn: "AppsFlyer",
        status: "published_new",
        publishedUsCompanyId: "us_appsflyer",
        oneLinerZh: "营销衡量公司。",
        updatedAt: "2026-07-01"
      }]
    }
  });

  assert.match(root.innerHTML, /data-us-directory-layout="cards"/);
  assert.match(root.innerHTML, /<svg data-utility-icon="grid"><\/svg><span>卡片显示<\/span>/);
  assert.match(root.innerHTML, /<svg data-utility-icon="settings"><\/svg><span>设置<\/span>/);
  assert.doesNotMatch(root.innerHTML, /data-view="us-radar"[^>]*hidden/);
  assert.match(root.innerHTML, /卡片显示/);
  assert.doesNotMatch(root.innerHTML, /data-wiki-home/);
  assert.doesNotMatch(root.innerHTML, /知识目录/);
  assert.doesNotMatch(root.innerHTML, /yahoo-directory-grid/);
  assert.doesNotMatch(root.innerHTML, /us-company-directory-card/);
  assert.match(root.innerHTML, /data-us-company="us_appsflyer"/);
  assert.match(root.innerHTML, /company-list-report/);
});

test("US company directory hides settings from non-admin users", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    utilityIcon: (name) => `<svg data-utility-icon="${escapeHtml(name)}"></svg>`,
    status: { directoryItems: [] }
  });

  assert.match(root.innerHTML, /卡片显示/);
  assert.doesNotMatch(root.innerHTML, /data-view="us-radar"|data-utility-icon="settings"/);
});

test("US company directory renders generated entry directory items", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      candidates: [],
      directoryItems: [{
        id: "entry:omen",
        nameEn: "Omen AI Inc.",
        status: "published_new",
        publishedEntryId: "entry_omen",
        updatedAt: "2026-06-30"
      }]
    }
  });

  assert.match(root.innerHTML, /Omen AI Inc\./);
  assert.match(root.innerHTML, /data-us-company="entry_omen"/);
  assert.doesNotMatch(root.innerHTML, /data-entry="entry_omen"/);
  assert.match(root.innerHTML, /未明确/);
  assert.doesNotMatch(root.innerHTML, /已生成/);
  assert.doesNotMatch(root.innerHTML, /自动处理中/);
});

test("US company directory prefers native US route when both entry ids exist", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      directoryItems: [{
        id: "entry:patronus",
        nameEn: "Patronus AI",
        status: "published_new",
        publishedEntryId: "entry_mr1ntbb7_8by1f",
        publishedUsCompanyId: "entry_mr1ntbb7_8by1f",
        updatedAt: "2026-07-01"
      }]
    }
  });

  assert.match(root.innerHTML, /data-us-company="entry_mr1ntbb7_8by1f"/);
  assert.doesNotMatch(root.innerHTML, /data-entry="entry_mr1ntbb7_8by1f"/);
});

test("US company directory keeps status filters out of the company list page", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    directoryFilter: "linked",
    directoryLayout: "list",
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      candidates: [
        { id: "published", nameEn: "Published AI", status: "published_new", publishedEntryId: "entry_1" },
        { id: "linked", nameEn: "Linked AI", status: "linked_existing", linkedEntryId: "entry_2" }
      ]
    }
  });

  assert.doesNotMatch(root.innerHTML, /data-us-directory-filter/);
  assert.match(root.innerHTML, /Linked AI/);
  assert.doesNotMatch(root.innerHTML, /Published AI/);
});

test("US company directory route search filters visible generated companies without rendering local search box", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    directorySearch: "exampleventures",
    directoryLayout: "list",
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      candidates: [
        { id: "one", nameEn: "Acme AI", status: "published_new", publishedEntryId: "entry_1", oneLinerZh: "已补全", investors: "ExampleVentures" },
        { id: "two", nameEn: "Other AI", status: "published_new", publishedEntryId: "entry_2", oneLinerZh: "已补全", investors: "Other Capital" }
      ]
    }
  });

  assert.doesNotMatch(root.innerHTML, /data-us-directory-search/);
  assert.doesNotMatch(root.innerHTML, /搜索 US 公司/);
  assert.match(root.innerHTML, /Acme AI/);
  assert.doesNotMatch(root.innerHTML, /Other AI/);
});
