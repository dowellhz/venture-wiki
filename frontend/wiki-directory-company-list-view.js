(function initWikiDirectoryCompanyListView(global) {
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
  function create(deps = {}) {
    const {
      viewModel,
      escapeHtml = (value) => String(value || ""),
      formatEntryIngestTime = () => "",
      formatCompanyCategoryText = () => "",
      getCompanyCurrentStage = () => "",
      buildPaginationPages = (currentPage, totalPages) => [currentPage].filter((page) => page <= totalPages)
    } = deps;

    function formatCompanyListMeta(currentPage, pageSize, total, itemLabel = "公司") {
      const start = (currentPage - 1) * pageSize + 1;
      return `显示第 ${start}-${Math.min(currentPage * pageSize, total)} 个，共 ${total} 个${itemLabel}`;
    }

    function renderCompanyPagination(currentPage, totalPages, pageAttribute = "data-company-page") {
      if (totalPages <= 1) return "";
      const pages = buildPaginationPages(currentPage, totalPages);
      return `<nav class="company-pagination" aria-label="公司列表分页">
        <button type="button" ${pageAttribute}="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>上一页</button>
        ${pages.map((page) => page === "..." ? `<span>...</span>` : `<button type="button" ${pageAttribute}="${page}" class="${page === currentPage ? "active" : ""}" aria-current="${page === currentPage ? "page" : "false"}">${page}</button>`).join("")}
        <button type="button" ${pageAttribute}="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>下一页</button>
      </nav>`;
    }

    function renderCompanyListRow(entry) {
      const stageText = getCompanyCurrentStage(entry);
      return `<button class="company-list-row" type="button" data-directory-list-row data-company-directory-row data-entry="${escapeHtml(entry.id)}" data-entry-title="${escapeHtml(entry.title)}" aria-label="打开${escapeHtml(entry.title)}条目">
        <strong>${escapeHtml(entry.title)}</strong><span class="company-list-stage">${escapeHtml(stageText || "未明确")}</span>
        <span class="company-list-category">${escapeHtml(formatCompanyCategoryText(entry))}</span>
        <em>${escapeHtml(entry.summary || "暂无摘要")}</em><time>${escapeHtml(formatEntryIngestTime(entry))}</time>
      </button>`;
    }

    function renderCompanyStageFilter(entries, filterOptions = {}) {
      const stages = Array.isArray(filterOptions.stages) ? filterOptions.stages : viewModel.getCompanyStageFilterOptions(entries);
      if (!stages.length) return "";
      const filterState = viewModel.getCompanyListFilterState();
      const canGroupStages = typeof viewModel.groupCompanyStageFilterOptions === "function";
      const groups = canGroupStages ? viewModel.groupCompanyStageFilterOptions(stages) : [];
      return `<div class="company-filter-group" aria-label="按阶段筛选公司"><span class="company-filter-label">阶段</span><div class="company-filter-options">
        <label class="company-filter-option ${filterState.allStagesActive ? "active" : ""}"><input type="checkbox" data-company-stage-filter="__all__" ${filterState.allStagesActive ? "checked" : ""} /><span>全部</span></label>
        ${canGroupStages
          ? groups.map((group) => { const active = group.stages.some((stage) => filterState.stageFilters.has(stage)); return `<label class="company-filter-option ${active ? "active" : ""}" title="包含：${escapeHtml(group.stages.join("、"))}"><input type="checkbox" data-company-stage-filter="__group__:${escapeHtml(group.key)}" ${active ? "checked" : ""} /><span>${escapeHtml(group.label)}</span></label>`; }).join("")
          : stages.map((stage) => { const active = filterState.stageFilters.has(stage); return `<label class="company-filter-option ${active ? "active" : ""}"><input type="checkbox" data-company-stage-filter="${escapeHtml(stage)}" ${active ? "checked" : ""} /><span>${escapeHtml(stage)}</span></label>`; }).join("")}
      </div></div>`;
    }

    function renderCompanyCategoryFilter(entries, filterOptions = {}) {
      const categories = Array.isArray(filterOptions.categories) ? filterOptions.categories : viewModel.getCompanyCategoryFilterOptions(entries);
      if (!categories.length) return "";
      const filterState = viewModel.getCompanyListFilterState();
      return `<div class="company-filter-group" aria-label="按大类筛选公司"><span class="company-filter-label">类别</span><div class="company-filter-options">
        <label class="company-filter-option ${filterState.allCategoriesActive ? "active" : ""}"><input type="checkbox" data-company-category-filter="__all__" ${filterState.allCategoriesActive ? "checked" : ""} /><span>全部</span></label>
        ${categories.map((category) => { const active = filterState.categoryFilters.has(category); return `<label class="company-filter-option ${active ? "active" : ""}"><input type="checkbox" data-company-category-filter="${escapeHtml(category)}" ${active ? "checked" : ""} /><span>${escapeHtml(category)}</span></label>`; }).join("")}
      </div></div>`;
    }

    const renderCompanyListFilters = (entries, filterOptions = {}) => `<div class="company-list-filters">${renderCompanyStageFilter(entries, filterOptions)}${renderCompanyCategoryFilter(entries, filterOptions)}</div>`;

    function renderCompanyListPage(page, options = {}) {
      const { total = 0, totalPages = 1, currentPage = 1, pageSize = COMPANY_DIRECTORY_PAGE_SIZE, pageEntries = [] } = page || {};
      const visible = pageEntries.filter((entry) => typeof viewModel.hasDisplayableCompanyEntryContent !== "function" || viewModel.hasDisplayableCompanyEntryContent(entry));
      return `<div class="company-list-meta">${escapeHtml(formatCompanyListMeta(currentPage, pageSize, total))}</div>
        <div class="company-list-report" data-directory-list-table data-directory-list-layout="standard" role="list" aria-label="${escapeHtml(options.ariaLabel || "公司条目列表")}">
          <div class="company-directory-header" data-directory-list-header aria-hidden="true"><span>公司</span><span>阶段</span><span>投资领域</span><span>简介</span><span>更新时间</span></div>
          ${visible.length ? visible.map(renderCompanyListRow).join("") : `<div class="empty">${escapeHtml(options.emptyText || "暂无公司条目")}</div>`}
        </div>
        ${renderCompanyPagination(currentPage, totalPages)}`;
    }

    function renderPaginatedCompanyList(entries, options = {}) {
      const page = viewModel.paginateCompanyEntries(entries, { pageSize: COMPANY_DIRECTORY_PAGE_SIZE, applyListFilters: Boolean(options.showStageFilter) });
      const filters = options.showStageFilter ? renderCompanyListFilters(entries) : "";
      return page.pageEntries.length ? `${filters}${renderCompanyListPage(page, options)}` : `${filters}<div class="empty">${escapeHtml(options.emptyText || "暂无公司条目")}</div>`;
    }

    return {
      renderPaginatedCompanyList,
      renderCompanyListPage,
      renderCompanyListFilters,
      renderCompanyStageFilter,
      renderCompanyCategoryFilter,
      renderCompanyListRow,
      formatCompanyListMeta,
      renderCompanyPagination
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryCompanyListView = api;
})(typeof window !== "undefined" ? window : globalThis);
