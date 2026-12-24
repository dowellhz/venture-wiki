(function initWikiDirectoryView(global) {
  const listStateViewFactory = typeof require === "function" ? require("./directory-list-state-view.js") : global.WikiDirectoryListStateView;
  const personViewFactory = typeof require === "function" ? require("./wiki-directory-person-view.js") : global.WikiDirectoryPersonView;
  const typeViewFactory = typeof require === "function" ? require("./wiki-directory-type-view.js") : global.WikiDirectoryTypeView;
  const companyListViewFactory = typeof require === "function" ? require("./wiki-directory-company-list-view.js") : global.WikiDirectoryCompanyListView;

  function create(deps = {}) {
    const {
      viewModel,
      escapeHtml = (value) => String(value || ""),
      renderBreadcrumb = () => "",
      navIcon = () => "",
      utilityIcon = () => "",
      categoryIcon = () => "",
      formatEntryIngestTime = () => "",
      formatCompanyCategoryText = () => "",
      getCompanyCurrentStage = () => "",
      buildPaginationPages = (currentPage, totalPages) => [currentPage].filter((page) => page <= totalPages)
    } = deps;
    const companyListRenderer = deps.companyListRenderer || companyListViewFactory?.create?.({
      viewModel, escapeHtml, formatEntryIngestTime, formatCompanyCategoryText,
      getCompanyCurrentStage, buildPaginationPages
    });
    const {
      renderPaginatedCompanyList, renderCompanyListPage, renderCompanyListFilters,
      renderCompanyStageFilter, renderCompanyCategoryFilter, renderCompanyListRow,
      formatCompanyListMeta, renderCompanyPagination
    } = companyListRenderer;
    const directoryListStateView = deps.directoryListStateView || listStateViewFactory?.create?.({ escapeHtml });
    const personDirectoryView = deps.personDirectoryView || personViewFactory?.create?.({
      viewModel,
      escapeHtml,
      renderBreadcrumb,
      utilityIcon,
      renderCompanyPagination,
      renderDirectoryTitleRow
    });
    const typeDirectoryView = deps.typeDirectoryView || typeViewFactory?.create?.({
      viewModel,
      escapeHtml,
      renderBreadcrumb,
      navIcon,
      utilityIcon,
      formatEntryIngestTime,
      directoryListStateView,
      formatCompanyListMeta,
      renderCompanyPagination,
      renderCompanyDirectory: (options) => renderCompanyDirectory(options),
      renderPersonDirectory: (options) => renderPersonDirectory(options)
    });

    function renderWikiHomeDirectory() {
      return typeDirectoryView.renderWikiHomeDirectory();
    }

    function renderTypeDirectory(type, options = {}) {
      return typeDirectoryView.renderTypeDirectory(type, options);
    }

    function renderTypeActiveJobStatus(status, type = "") {
      return typeDirectoryView.renderTypeActiveJobStatus(status, type);
    }

    function renderDirectoryTitleRow(title, statusType) {
      const activeJobStatus = statusType && typeof viewModel.getTypeActiveJobStatuses === "function"
        ? viewModel.getTypeActiveJobStatuses(statusType)
        : (statusType ? viewModel.getTypeActiveJobStatus?.(statusType) : null);
      return `
        <div class="directory-title-row">
          <h2>${escapeHtml(title)}</h2>
          ${renderTypeActiveJobStatus(activeJobStatus, statusType)}
        </div>
      `;
    }

    function renderIndustryReportGraphSection() {
      return typeDirectoryView.renderIndustryReportGraphSection();
    }

    function renderCompanyDirectory(options = {}) {
      const ui = viewModel.getCompanyDirectoryRouteState();
      if (ui.level1 && ui.level2) return renderCompanyEntryDirectory(ui.level1, ui.level2, options.companyPageState);
      if (ui.level1) return renderCompanyLevel2Directory(ui.level1, options.companyPageState);
      return renderCompanyLevel1Directory(options.companyPageState);
    }

    function renderPersonDirectory(options = {}) {
      return personDirectoryView.renderPersonDirectory(options);
    }

    function renderCompanyLevel1Directory(companyPageState = null) {
      const { taxonomy, isListLayout, companyCount } = viewModel.getCompanyLevel1Directory();
      const pageTotal = companyPageState?.page && companyPageState?.source !== "local-initial" ? Number(companyPageState.page.total) : NaN;
      const displayCompanyCount = Number.isFinite(pageTotal) ? pageTotal : companyCount;
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "公司" }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow("公司", "公司")}
              <p class="summary">${isListLayout ? (Number.isFinite(pageTotal) ? `直接列出全部公司条目，共 ${displayCompanyCount} 个。` : ((companyPageState?.status === "error" || companyPageState?.error) ? "公司条目加载失败。" : "直接列出全部公司条目。")) : "按投资领域浏览公司条目。先进入一级领域，再进入二级领域。"}</p>
            </div>
            <div class="directory-actions">
              <button class="export-button directory-mode-button ${isListLayout ? "active" : ""}" type="button" data-company-directory-layout="${isListLayout ? "cards" : "list"}" aria-label="${isListLayout ? "卡片显示" : "列表显示"}">
                ${utilityIcon(isListLayout ? "grid" : "list")}<span>${isListLayout ? "卡片显示" : "列表显示"}</span>
              </button>
              <button class="export-button" type="button" data-add-entry-type="公司" aria-label="增加公司条目">${utilityIcon("plus")}<span>增加公司</span></button>
            </div>
          </div>
          ${isListLayout ? renderCompanyListDirectory(companyPageState) : renderCompanyCardDirectory(taxonomy)}
        </article>
      `;
    }

    function renderCompanyCardDirectory() {
      const categoryItems = viewModel.getCompanyCardCategories();
      return `
        <div class="yahoo-directory-grid">
          ${categoryItems.map((category) => `
              <button class="directory-card yahoo-directory-card" type="button" data-company-level1="${escapeHtml(category.level1)}" aria-label="进入${escapeHtml(category.level1)}目录" title="进入${escapeHtml(category.level1)}目录">
                <span class="directory-card-icon">${categoryIcon(category.level1)}</span>
                <span class="directory-card-copy">
                  <span class="directory-card-title">${escapeHtml(category.level1)}</span>
                  <em>${escapeHtml(formatCompanyCategoryPreview(category.level2))}${category.level2.length > 4 ? " ..." : ""}</em>
                </span>
                <strong>${category.count}</strong>
              </button>
          `).join("")}
        </div>
        ${renderCompanyCardPreviewList()}
      `;
    }

    function formatCompanyCategoryPreview(level2Items = []) {
      return level2Items.slice(0, 4).map((item) => {
        if (item && typeof item === "object") return item.name || item.level2 || item.label || item.value || "";
        return item || "";
      }).filter(Boolean).join(" / ");
    }

    function renderCompanyCardPreviewList() {
      const entries = viewModel.getCompanyCardPreviewEntries?.(5) || [];
      if (!entries.length) return "";
      return `
        <div class="directory-section company-card-preview-list">
          <div class="section-subhead">
            <strong>公司列表</strong>
            <button class="ghost-button compact-button" type="button" data-company-directory-list="1">更多</button>
          </div>
          <div class="company-list-report" role="list" aria-label="公司条目预览列表">
            ${entries.map(renderCompanyListRow).join("")}
          </div>
        </div>
      `;
    }

    function renderCompanyListDirectory(companyPageState = null) {
      return renderCompanyListPageState(companyPageState, "公司条目列表");
    }

    function renderCompanyListPageState(companyPageState, ariaLabel) {
      if (companyPageState?.status === "error" || companyPageState?.error) return directoryListStateView.renderCompanyListError(ariaLabel);
      if (companyPageState?.page) {
        const page = companyPageState.page;
        const filters = page.filterOptions ? renderCompanyListFilters(page.pageEntries || [], page.filterOptions) : "";
        return `${filters}${renderCompanyListPage(page, { ariaLabel })}`;
      }
      return directoryListStateView.renderCompanyListShell(ariaLabel);
    }

    function renderCompanyLevel2Directory(level1, companyPageState = null) {
      const page = viewModel.getCompanyLevel2Directory?.(level1) || {};
      const category = page.category || { level1, level2: ["未明确领域"] };
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "公司", type: "公司" }, { label: level1 }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow(level1, "公司")}
              <p class="summary">先按二级投资领域筛选，也可以直接打开下方公司条目。</p>
            </div>
          </div>
          <div class="directory-section">
            <h3>子分类</h3>
            <div class="directory-grid">
              ${category.level2.map((level2) => `
                <button class="directory-card" type="button" data-company-level2="${escapeHtml(level2)}" data-company-parent-level1="${escapeHtml(level1)}" aria-label="进入${escapeHtml(level2)}目录" title="进入${escapeHtml(level2)}目录">
                  <span class="directory-card-icon">${utilityIcon("folder")}</span>
                  <span class="directory-card-title">${escapeHtml(level2)}</span>
                  <strong>${viewModel.countCompaniesInLevel2?.(level1, level2) || 0}</strong>
                </button>
              `).join("")}
            </div>
          </div>
          <div class="directory-section">
            <h3>公司列表</h3>
            ${renderCompanyListPageState(companyPageState, level1 + "公司条目列表")}
          </div>
        </article>
      `;
    }

    function renderCompanyEntryDirectory(level1, level2, companyPageState = null) {
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "公司", type: "公司" }, { label: level1, companyLevel1: level1 }, { label: level2 }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow(level2, "公司")}
              <p class="summary">${escapeHtml(level1)} / ${escapeHtml(level2)}，公司条目列表。</p>
            </div>
          </div>
          ${renderCompanyListPageState(companyPageState, level2 + "公司条目列表")}
        </article>
      `;
    }

    return {
      renderWikiHomeDirectory,
      renderTypeDirectory,
      renderTypeActiveJobStatus,
      renderIndustryReportGraphSection,
      renderCompanyDirectory,
      renderPersonDirectory,
      renderPersonLevel1Directory: personDirectoryView.renderPersonLevel1Directory,
      renderPersonLevel2Directory: personDirectoryView.renderPersonLevel2Directory,
      renderPersonEntryDirectory: personDirectoryView.renderPersonEntryDirectory,
      renderPersonListRow: personDirectoryView.renderPersonListRow,
      renderCompanyLevel1Directory,
      renderCompanyCardDirectory,
      renderCompanyCardPreviewList,
      renderCompanyListDirectory,
      renderCompanyListDirectoryShell: directoryListStateView.renderCompanyListShell,
      renderCompanyLevel2Directory,
      renderCompanyEntryDirectory,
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
  global.WikiDirectoryView = api;
})(typeof window !== "undefined" ? window : globalThis);
