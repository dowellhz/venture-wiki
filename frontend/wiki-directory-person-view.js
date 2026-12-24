(function initWikiDirectoryPersonView(global) {
  const PERSON_DIRECTORY_PAGE_SIZE = 15;
  const currentRoleSummary = typeof require === "function"
    ? require("../person/person-current-role-summary.js")
    : global.PersonCurrentRoleSummary;

  function create(deps = {}) {
    const {
      viewModel,
      escapeHtml = (value) => String(value || ""),
      renderBreadcrumb = () => "",
      utilityIcon = () => "",
      renderCompanyPagination = () => "",
      renderDirectoryTitleRow = () => ""
    } = deps;

    function renderPersonDirectory(options = {}) {
      const ui = viewModel.getPersonDirectoryRouteState?.() || {};
      const pageState = options.typePageState || null;
      if (ui.level1 && ui.level2) return renderPersonEntryDirectory(ui.level1, ui.level2, pageState);
      if (ui.level1) return renderPersonLevel2Directory(ui.level1, pageState);
      return renderPersonLevel1Directory(pageState);
    }

    function renderPersonLevel1Directory(pageState = null) {
      const { personCount } = viewModel.getPersonLevel1Directory?.() || { personCount: 0 };
      const page = pageState?.page || null;
      const entries = page?.pageEntries || viewModel.getFilteredPersonEntries?.() || [];
      const total = page ? Number(page.total || 0) : personCount;
      const isLoading = pageState
        ? pageState.status === "loading" && !page
        : isLoadingEmptyPersonDirectory(entries);
      const hasError = pageState?.status === "error" || pageState?.error;
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "人物" }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow("人物", "人物")}
              <p class="summary">${hasError ? "人物数据加载失败。" : (isLoading ? "正在加载人物数据。" : `共 ${total} 个人物条目。点击人物进入详情页。`)}</p>
            </div>
            <div class="directory-actions">
              <button class="export-button" type="button" data-add-entry-type="人物" aria-label="增加人物条目">${utilityIcon("plus")}<span>增加人物</span></button>
            </div>
          </div>
          ${hasError
            ? `<div class="error-state">人物列表加载失败，请稍后重试。</div>`
            : renderPersonListSection(entries, { page, emptyText: "暂无人物数据", loadingText: "正在加载人物", isLoading })}
        </article>
      `;
    }

    function renderPersonLevel2Directory(level1, pageState = null) {
      const page = viewModel.getPersonLevel2Directory?.(level1) || {};
      const category = page.category || { level1, level2: ["未明确领域"] };
      const remotePage = pageState?.page || null;
      const entries = remotePage?.pageEntries || page.entries || viewModel.getFilteredPersonEntries?.({ level1 }) || [];
      const total = remotePage ? Number(remotePage.total || 0) : entries.length;
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "人物", type: "人物" }, { label: level1 }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow(level1, "人物")}
              <p class="summary">按二级行业筛选人物，也可以直接打开下方人物档案。共 ${total} 个人物。</p>
            </div>
          </div>
          <div class="directory-section">
            <h3>子分类</h3>
            <div class="directory-grid">
              ${(category.level2 || []).map((level2) => `
                <button class="directory-card" type="button" data-person-level2="${escapeHtml(level2)}" data-person-parent-level1="${escapeHtml(level1)}" aria-label="进入${escapeHtml(level2)}人物目录" title="进入${escapeHtml(level2)}人物目录">
                  <span class="directory-card-icon">${utilityIcon("folder")}</span>
                  <span class="directory-card-title">${escapeHtml(level2)}</span>
                  <strong>${viewModel.countPersonsInLevel2?.(level1, level2) || 0}</strong>
                </button>
              `).join("")}
            </div>
          </div>
          ${renderPersonListSection(entries, { page: remotePage, emptyText: "该分类下暂无人物", isLoading: pageState?.status === "loading" && !remotePage })}
        </article>
      `;
    }

    function renderPersonEntryDirectory(level1, level2, pageState = null) {
      const page = viewModel.getPersonEntryDirectory?.(level1, level2) || {};
      const remotePage = pageState?.page || null;
      const entries = remotePage?.pageEntries || page.entries || viewModel.getFilteredPersonEntries?.({ level1, level2 }) || [];
      const total = remotePage ? Number(remotePage.total || 0) : entries.length;
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: "人物", type: "人物" }, { label: level1, personLevel1: level1 }, { label: level2 }])}
          <div class="directory-head">
            <div>
              ${renderDirectoryTitleRow(level2, "人物")}
              <p class="summary">${escapeHtml(level1)} / ${escapeHtml(level2)}，共 ${total} 个人物。</p>
            </div>
          </div>
          ${renderPersonListSection(entries, { page: remotePage, emptyText: "该分类下暂无人物", isLoading: pageState?.status === "loading" && !remotePage })}
        </article>
      `;
    }

    function renderPersonListSection(entries, options = {}) {
      return `
        <div class="directory-section">
          ${renderPaginatedPersonList(entries, options)}
        </div>
      `;
    }

    function renderPaginatedPersonList(entries, options = {}) {
      const pageSize = PERSON_DIRECTORY_PAGE_SIZE;
      const page = options.page || (viewModel.paginateTypeEntries
        ? viewModel.paginateTypeEntries(entries, { pageSize })
        : { pageEntries: entries, currentPage: 1, totalPages: 1, total: entries.length, pageSize });
      const { totalPages, currentPage, pageEntries } = page;
      if (!pageEntries.length && (options.isLoading || isLoadingEmptyPersonDirectory(pageEntries))) {
        return `<div class="loading-state" aria-busy="true">${escapeHtml(options.loadingText || "正在加载")}</div>`;
      }
      if (!pageEntries.length) return `<div class="empty">${escapeHtml(options.emptyText || "暂无人物")}</div>`;
      return `
        <div class="company-list-report person-directory-list" data-directory-list-table data-directory-list-layout="person" role="list" aria-label="人物列表">
          <div class="person-directory-header" data-directory-list-header aria-hidden="true">
            <span>姓名</span>
            <span>职位</span>
            <span>公司</span>
          </div>
          ${pageEntries.map(renderPersonListRow).join("")}
        </div>
        ${renderCompanyPagination(currentPage, totalPages, "data-directory-page")}
      `;
    }

    function isLoadingEmptyPersonDirectory(entries) {
      return !entries.length && Boolean(viewModel.getDirectoryDataLoading?.());
    }

    function renderPersonListRow(entry) {
      const profile = entry.personProfile || {};
      const legacyCurrentRole = currentRoleSummary?.resolvePersonCurrentRoleSummary?.(entry) || {};
      const currentCompanies = Array.isArray(entry.currentCompanies) && entry.currentCompanies.length
        ? entry.currentCompanies
        : legacyCurrentRole.currentCompanies;
      const companies = summarizeCompanies(currentCompanies, entry.sections?.关联公司);
      const currentTitle = entry.currentTitle || legacyCurrentRole.currentTitle || profile.currentTitle || "";
      return `
        <button class="company-list-row directory-entry-row person-directory-row" type="button" data-directory-list-row data-entry="${escapeHtml(entry.id)}" aria-label="打开${escapeHtml(entry.title)}人物档案" title="打开${escapeHtml(entry.title)}人物档案">
          <strong class="person-directory-name">${escapeHtml(entry.title)}</strong>
          ${currentTitle
            ? `<span class="person-directory-role">${escapeHtml(currentTitle)}</span>`
            : `<span class="person-directory-missing">职位待补充</span>`}
          ${companies
            ? `<em class="company-list-company">${renderCompanyGlyph()}<span>${escapeHtml(companies)}</span></em>`
            : `<span class="person-directory-missing">公司待补充</span>`}
        </button>
      `;
    }

    function summarizeCompanies(values, fallback = "") {
      const companies = Array.isArray(values)
        ? Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)))
        : [];
      if (!companies.length) return String(fallback || "").trim();
      const visible = companies.slice(0, 2).join("、");
      return companies.length > 2 ? `${visible} 等 ${companies.length} 家` : visible;
    }

    function renderCompanyGlyph() {
      return `<span class="company-inline-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-3"/><path d="M9 9h.01M9 13h.01M9 17h.01M15 13h.01M15 17h.01"/></svg></span>`;
    }

    return {
      renderPersonDirectory,
      renderPersonLevel1Directory,
      renderPersonLevel2Directory,
      renderPersonEntryDirectory,
      renderPersonListRow
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryPersonView = api;
})(typeof window !== "undefined" ? window : globalThis);
