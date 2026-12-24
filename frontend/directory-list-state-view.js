(function initWikiDirectoryListStateView(global) {
  function create(deps = {}) {
    const { escapeHtml = (value) => String(value || "") } = deps;

    function renderCompanyListShell(ariaLabel = "公司条目列表") {
      return `
        <div class="company-list-meta"></div>
        <div class="company-list-report" role="list" aria-label="${escapeHtml(ariaLabel)}">
          <div class="loading-state" aria-busy="true">正在加载公司条目</div>
        </div>
        <nav class="company-pagination" aria-label="公司列表分页"></nav>
      `;
    }

    function renderCompanyListError(ariaLabel = "公司条目列表") {
      return `
        <div class="company-list-meta">公司列表加载失败，请稍后重试。</div>
        <div class="company-list-report" role="list" aria-label="${escapeHtml(ariaLabel)}">
          <div class="empty">公司列表加载失败</div>
        </div>
        <nav class="company-pagination" aria-label="公司列表分页"></nav>
      `;
    }

    function renderTypePageError(type) {
      return `
        <div class="company-list-meta">${escapeHtml(type)}列表加载失败，请稍后重试。</div>
        <div class="company-list-report" role="list" aria-label="${escapeHtml(type)}条目列表">
          <div class="empty">${escapeHtml(type)}列表加载失败</div>
        </div>
        <nav class="company-pagination" aria-label="${escapeHtml(type)}列表分页"></nav>
      `;
    }

    function renderTypePageShell(type) {
      return `
        <div class="company-list-meta"></div>
        <div class="company-list-report" role="list" aria-label="${escapeHtml(type)}条目列表">
          <div class="loading-state" aria-busy="true">正在加载${escapeHtml(type)}条目...</div>
        </div>
        <nav class="company-pagination" aria-label="${escapeHtml(type)}列表分页"></nav>
      `;
    }

    return {
      renderCompanyListShell,
      renderCompanyListError,
      renderTypePageShell,
      renderTypePageError
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryListStateView = api;
})(typeof window !== "undefined" ? window : globalThis);
