(function initWikiUsCompanyViewDirectoryRenderer(global) {
  const EMPTY_US_COMPANY_DIRECTORY_TEXT = "正在加载海外公司...";
  const paginationConfig = global.WikiDirectoryPagination || (typeof require !== "undefined" ? require("../../shared/directory-pagination.js") : {});
  const { COMPANY_DIRECTORY_PAGE_SIZE } = paginationConfig;
  const categoryModel = global.WikiUsCompanyViewCategoryModel || (typeof require !== "undefined" ? require("./view-category-model.js") : {});
  const directoryModel = global.WikiUsCompanyViewDirectoryModel || (typeof require !== "undefined" ? require("./view-directory-model.js") : {});
  const candidateModel = global.WikiUsCompanyViewRadarCandidateModel || (typeof require !== "undefined" ? require("./view-radar-candidate-model.js") : {});
  const detailView = global.WikiUsCompanyViewDetail || (typeof require !== "undefined" ? require("./view-detail.js") : {});
  const jobStatusModel = global.WikiDirectoryJobStatus || (typeof require !== "undefined" ? require("../wiki-directory-job-status.js") : {});
  const ingestStatusView = global.WikiDirectoryIngestStatusView || (typeof require !== "undefined" ? require("../directory-ingest-status-view.js") : {});
  const { buildUsCompanyCategoryCards, filterUsCompaniesByCategory, readUsCompanyCategory } = categoryModel;
  const { buildPaginationPages, filterDirectoryCandidates, isGeneratedUsCompany, paginateUsCompanies, readUsCompanyFundingStage, readUsCompanyOpenId } = directoryModel;
  const { filterBySearch } = candidateModel;
  const { renderUsCompanyDetailPage } = detailView;
function renderUsCompanyDirectoryView({
  $,
  status,
  directoryStatus = null,
  directoryActivity = null,
  directoryFilter = "all",
  directoryLayout = "list",
  directoryCategory = "",
  directoryPage = 1,
  directorySearch = "",
  selectedCompanyDetail = null,
  selectedCompanyLoading = false,
  selectedCompanyLoadingTitle = "",
  selectedCompanyError = "",
  showSettings = false,
  escapeHtml,
  formatAuditTime,
  formatRichText = (value) => escapeHtml(value),
  categoryIcon = null,
  utilityIcon = () => "",
  renderUsCompanyEntryArticle = null
}) {
  const root = $("#usCompanyDirectoryView");
  if (!root) return;
  if (selectedCompanyLoading || selectedCompanyError || selectedCompanyDetail?.company) {
    root.innerHTML = renderUsCompanyDetailPage({
      detail: selectedCompanyDetail,
      loading: selectedCompanyLoading,
      loadingTitle: selectedCompanyLoadingTitle,
      error: selectedCompanyError,
      escapeHtml,
      formatAuditTime,
      formatRichText,
      directoryCategory,
      renderUsCompanyEntryArticle
    });
    return;
  }
  const directoryData = directoryStatus && typeof directoryStatus === "object" ? directoryStatus : status;
  const candidates = Array.isArray(directoryData?.directoryItems) ? directoryData.directoryItems : (Array.isArray(status?.candidates) ? status.candidates : []);
  const visible = candidates.filter(isGeneratedUsCompany);
  const isListLayout = directoryLayout === "list";
  const serverPagedList = isListLayout && directoryData?.directoryServerPaged && directoryData?.directoryPagination;
  const categorized = serverPagedList ? visible : filterUsCompaniesByCategory(visible, directoryCategory);
  const filtered = serverPagedList ? visible : filterBySearch(filterDirectoryCandidates(categorized, directoryFilter), directorySearch);
  const displayedTotal = directoryData?.directoryServerPaged
    ? Number(directoryData.directoryTotal || visible.length)
    : categorized.length;
  const categoryCards = buildUsCompanyCategoryCards(visible, directoryData?.directoryCategoryFacets);
  const activeIngestStatuses = jobStatusModel.collectUsCompanyActiveJobStatuses?.(directoryActivity ?? status?.candidates) || [];
  const listPage = serverPagedList
    ? serverDirectoryPage(filtered, directoryData.directoryPagination, directoryData.directoryTotal)
    : paginateUsCompanies(filtered, { page: directoryPage, pageSize: COMPANY_DIRECTORY_PAGE_SIZE });
  root.innerHTML = `
    <article class="wiki-article directory-article">
      ${renderUsDirectoryBreadcrumb(directoryCategory, escapeHtml)}
      <div class="directory-head">
        <div>
          <div class="directory-title-row">
            <h2>海外</h2>
            ${ingestStatusView.renderDirectoryIngestStatuses?.(activeIngestStatuses, escapeHtml) || ""}
          </div>
          <p class="summary">${isListLayout ? `${directoryCategory ? `${directoryCategory}，` : ""}直接列出已经生成或链接到正式条目的海外公司，共 ${displayedTotal} 个。` : `按分类浏览已经生成或链接到正式条目的海外公司，共 ${displayedTotal} 个。`}</p>
        </div>
        <div class="directory-actions">
          <button class="export-button directory-mode-button ${isListLayout ? "active" : ""}" type="button" data-us-directory-layout="${isListLayout ? "cards" : "list"}" aria-label="${isListLayout ? "卡片显示" : "列表显示"}">${utilityIcon(isListLayout ? "grid" : "list")}<span>${isListLayout ? "卡片显示" : "列表显示"}</span></button>
          ${showSettings ? `<button class="export-button" type="button" data-view="us-radar" aria-label="打开海外公司设置">${utilityIcon("settings")}<span>设置</span></button>` : ""}
        </div>
      </div>
      ${isListLayout ? `
        ${directoryCategory ? `<div class="company-list-filters us-company-list-filters">
          ${directoryCategory ? `<button class="company-filter-option active" type="button" data-us-directory-category="">${escapeHtml(directoryCategory)} ×</button>` : ""}
        </div>` : ""}
        ${renderUsCompanyListPage(listPage, { escapeHtml, formatAuditTime, ariaLabel: "海外公司列表" })}
      ` : renderUsCompanyCardDirectory(filtered, {
        escapeHtml,
        formatAuditTime,
        totalCount: displayedTotal,
        directorySearch,
        categoryCards,
        categoryIcon
      })}
    </article>
  `;
}

function serverDirectoryPage(items = [], pagination = {}, total = items.length) {
  const pageSize = Math.max(1, Number.parseInt(pagination.pageSize, 10) || COMPANY_DIRECTORY_PAGE_SIZE);
  const currentPage = Math.max(1, Number.parseInt(pagination.page, 10) || 1);
  const safeTotal = Math.max(0, Number(total || items.length) || 0);
  return {
    total: safeTotal,
    totalPages: Math.max(1, Number.parseInt(pagination.pageCount, 10) || Math.ceil(safeTotal / pageSize) || 1),
    currentPage,
    pageSize,
    pageEntries: Array.isArray(items) ? items : []
  };
}

function renderDirectoryFilters(current, metrics, total, escapeHtml) {
  const options = [
    ["all", "全部", total],
    ["published", "已生成", metrics.published],
    ["linked", "已链接", metrics.linked]
  ];
  return `
    <div class="segmented-control us-directory-filter" aria-label="海外公司状态筛选">
      ${options.map(([value, label, count]) => `
        <button type="button" class="${String(current || "all") === value ? "active" : ""}" data-us-directory-filter="${escapeHtml(value)}">${escapeHtml(label)} <span>${escapeHtml(String(count || 0))}</span></button>
      `).join("")}
    </div>
  `;
}

function renderUsCompanyListPage(page = {}, options = {}) {
  const {
    total = 0,
    totalPages = 1,
    currentPage = 1,
    pageSize = COMPANY_DIRECTORY_PAGE_SIZE,
    pageEntries = []
  } = page;
  const {
    escapeHtml,
    formatAuditTime,
    ariaLabel = "海外公司列表"
  } = options;
  const emptyText = total ? "当前筛选下暂无海外公司。" : EMPTY_US_COMPANY_DIRECTORY_TEXT;
  return `
    <div class="company-list-meta">${escapeHtml(formatUsCompanyListMeta(currentPage, pageSize, total, pageEntries.length))}</div>
    <div class="company-list-report" data-directory-list-table data-directory-list-layout="standard" role="list" aria-label="${escapeHtml(ariaLabel)}">
      <div data-directory-list-header aria-hidden="true"><span>公司</span><span>阶段</span><span>投资领域</span><span>简介</span><span>更新时间</span></div>
      ${pageEntries.length
        ? pageEntries.map((item) => renderUsCompanyListRow(item, escapeHtml, formatAuditTime)).join("")
        : `<div class="empty">${escapeHtml(emptyText)}</div>`}
    </div>
    ${renderUsCompanyPagination(currentPage, totalPages)}
  `;
}

function formatUsCompanyListMeta(currentPage, pageSize, total, visibleCount) {
  if (!total || !visibleCount) return `显示第 0-0 个，共 ${total} 个公司`;
  const start = (currentPage - 1) * pageSize + 1;
  const end = Math.min(start + visibleCount - 1, total);
  return `显示第 ${start}-${end} 个，共 ${total} 个公司`;
}

function renderUsCompanyPagination(currentPage, totalPages) {
  if (totalPages <= 1) return `<nav class="company-pagination" aria-label="海外公司列表分页"></nav>`;
  const pages = buildPaginationPages(currentPage, totalPages);
  return `
    <nav class="company-pagination" aria-label="海外公司列表分页">
      <button type="button" data-us-company-page="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>上一页</button>
      ${pages.map((page) => page === "..."
        ? `<span>...</span>`
        : `<button type="button" data-us-company-page="${page}" class="${page === currentPage ? "active" : ""}" aria-current="${page === currentPage ? "page" : "false"}">${page}</button>`
      ).join("")}
      <button type="button" data-us-company-page="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>下一页</button>
    </nav>
  `;
}

function renderUsCompanyListRow(item, escapeHtml, formatAuditTime) {
  const title = item.nameEn || item.companyName || "-";
  const stage = readUsCompanyFundingStage(item);
  const category = item.investmentFieldText || readUsCompanyCategory(item);
  const summary = item.oneLinerZh || item.descriptionZh || item.oneLinerEn || item.sourceTitle || "暂无摘要";
  const time = item.updatedAt ? formatAuditTime(item.updatedAt) : "";
  const companyId = readUsCompanyOpenId(item);
  const content = `
    <strong>${escapeHtml(title)}</strong>
    <span class="company-list-stage">${escapeHtml(stage)}</span>
    <span class="company-list-category">${escapeHtml(category)}</span>
    <em>${escapeHtml(summary)}</em>
    <time>${escapeHtml(time)}</time>
  `;
  if (companyId) {
    return `<button class="company-list-row" type="button" data-directory-list-row data-us-company="${escapeHtml(companyId)}" data-us-company-title="${escapeHtml(title)}" aria-label="打开海外公司${escapeHtml(title)}" title="打开海外公司${escapeHtml(title)}">${content}</button>`;
  }
  return `<div class="company-list-row" data-directory-list-row role="listitem" aria-label="${escapeHtml(title)}">${content}</div>`;
}

function renderUsCompanyCardDirectory(items = [], options = {}) {
  const {
    escapeHtml,
    formatAuditTime,
    totalCount = items.length,
    directorySearch = "",
    categoryCards = buildUsCompanyCategoryCards(items),
    categoryIcon = null
  } = options;
  const emptyText = totalCount ? "当前筛选下暂无海外公司。" : EMPTY_US_COMPANY_DIRECTORY_TEXT;
  const cards = directorySearch ? buildUsCompanyCategoryCards(items) : categoryCards;
  return `
    ${!totalCount ? `<div class="empty">${escapeHtml(emptyText)}</div>` : ""}
    ${cards.length ? `
      <div class="yahoo-directory-grid us-company-directory-grid" role="list" aria-label="海外公司目录">
        ${cards.map((category) => renderUsCompanyCategoryCard(category, escapeHtml, categoryIcon)).join("")}
      </div>
      ${renderUsCompanyCardPreviewList(items, escapeHtml, formatAuditTime)}
    ` : `<div class="empty">${escapeHtml(emptyText)}</div>`}
  `;
}

function renderUsDirectoryBreadcrumb(category = "", escapeHtml = (value) => String(value || "")) {
  const currentCategory = String(category || "").trim();
  return `
    <nav class="wiki-breadcrumb" aria-label="面包屑">
      ${currentCategory
        ? `<button type="button" data-us-directory-category="">海外</button><span>/</span><strong>${escapeHtml(currentCategory)}</strong>`
        : `<strong>海外</strong>`}
    </nav>
  `;
}

function renderUsCompanyCategoryCard(category = {}, escapeHtml, categoryIcon = null) {
  const iconHtml = typeof categoryIcon === "function"
    ? categoryIcon(category.name)
    : escapeHtml(category.icon || "US");
  return `
    <button class="directory-card yahoo-directory-card us-company-directory-card" type="button" data-us-directory-category="${escapeHtml(category.name)}" aria-label="进入${escapeHtml(category.name)}海外公司目录" title="进入${escapeHtml(category.name)}海外公司目录">
    <span class="directory-card-icon">${iconHtml}</span>
    <span class="directory-card-copy">
      <span class="directory-card-title">${escapeHtml(category.name)}</span>
      <em>${escapeHtml(category.preview || "海外公司")}</em>
    </span>
    <strong>${escapeHtml(String(category.count || 0))}</strong>
    </button>
  `;
}

function renderUsCompanyCardPreviewList(items = [], escapeHtml, formatAuditTime) {
  const previewItems = (items || []).slice(0, 5);
  if (!previewItems.length) return "";
  return `
    <div class="directory-section company-card-preview-list">
      <div class="section-subhead">
        <strong>公司列表</strong>
        <button class="ghost-button compact-button" type="button" data-us-directory-layout="list">更多</button>
      </div>
      <div class="company-list-report" role="list" aria-label="海外公司条目预览列表">
        ${previewItems.map((item) => renderUsCompanyListRow(item, escapeHtml, formatAuditTime)).join("")}
      </div>
    </div>
  `;
}

  const api = { formatUsCompanyListMeta, renderDirectoryFilters, renderUsCompanyCardDirectory, renderUsCompanyCardPreviewList, renderUsCompanyDirectoryView, renderUsCompanyListPage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewDirectoryRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
