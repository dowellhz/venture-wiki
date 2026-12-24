(function initWikiCompanyDirectoryPageView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      documentRef = global.document,
      wikiDirectoryView
    } = deps;

    function renderDirectoryMain(html = "") {
      const detail = query("#entryDetail");
      if (!detail) return false;
      detail.innerHTML = html;
      return true;
    }

    function clearTrace() {
      const trace = query("#entryTrace");
      if (trace) trace.innerHTML = "";
    }

    function replaceListPage(targets, next) {
      if (!targets || !next) return false;
      if (isSameListPage(targets, next)) return true;
      if (next.filters) {
        if (targets.filters) targets.filters.replaceWith(next.filters);
        else targets.meta.before(next.filters);
      }
      targets.meta.replaceWith(next.meta);
      targets.report.replaceWith(next.report);
      targets.pagination.replaceWith(next.pagination);
      return true;
    }

    function renderCompanyPageFragment(page, ariaLabel) {
      const filters = page?.filterOptions
        ? wikiDirectoryView.renderCompanyListFilters(page.pageEntries || [], page.filterOptions)
        : "";
      return renderListPageFragment(`${filters}${wikiDirectoryView.renderCompanyListPage(page, { ariaLabel })}`);
    }

    function renderListPageFragment(html) {
      const template = documentRef.createElement("template");
      template.innerHTML = html || "";
      return readListPageFragment(template);
    }

    function renderCompanyPageLoadErrorFragment() {
      return renderListPageFragment(`
        <div class="company-list-meta">公司列表加载失败，请稍后重试。</div>
        <div class="company-list-report" role="list" aria-label="公司条目列表">
          <div class="empty">公司列表加载失败</div>
        </div>
        <nav class="company-pagination" aria-label="公司列表分页"></nav>
      `);
    }

    function readListPageFragment(template) {
      const meta = template.content.querySelector(".company-list-meta");
      const report = template.content.querySelector(".company-list-report");
      const filters = template.content.querySelector(".company-list-filters");
      let pagination = template.content.querySelector(".company-pagination");
      if (!meta || !report) return null;
      if (!pagination) {
        pagination = documentRef.createElement("nav");
        pagination.className = "company-pagination";
        pagination.setAttribute("aria-label", "公司列表分页");
      }
      return { filters, meta, report, pagination };
    }

    function getListPageTargets() {
      const detail = query("#entryDetail");
      const filters = detail?.querySelector?.(".company-list-filters") || null;
      const meta = detail?.querySelector?.(".company-list-meta");
      const report = detail?.querySelector?.(".company-list-report");
      const pagination = detail?.querySelector?.(".company-pagination");
      if (!detail || !meta || !report || !pagination) return null;
      return { detail, filters, meta, report, pagination };
    }

    function updateIndustryContentTypeCounts(counts = {}) {
      const detail = query("#entryDetail");
      if (!detail || !counts || typeof counts !== "object") return false;
      let updated = false;
      for (const button of detail.querySelectorAll("[data-industry-content-type]")) {
        const contentType = String(button.dataset.industryContentType || "");
        if (!Object.prototype.hasOwnProperty.call(counts, contentType)) continue;
        const count = button.querySelector("strong");
        if (!count) continue;
        count.textContent = String(Math.max(0, Number(counts[contentType]) || 0));
        updated = true;
      }
      return updated;
    }

    function isSameListPage(current, next) {
      return normalizeComparableMarkup(current.filters) === normalizeComparableMarkup(next.filters)
        && normalizeComparableText(current.meta) === normalizeComparableText(next.meta)
        && normalizeComparableText(current.report) === normalizeComparableText(next.report)
        && normalizeComparableText(current.pagination) === normalizeComparableText(next.pagination);
    }

    function normalizeComparableText(node) {
      return String(node?.textContent || "").replace(/\s+/g, " ").trim();
    }

    function normalizeComparableMarkup(node) {
      return String(node?.outerHTML || "").replace(/\s+/g, " ").trim();
    }

    return {
      renderDirectoryMain,
      clearTrace,
      replaceListPage,
      renderCompanyPageFragment,
      renderListPageFragment,
      renderCompanyPageLoadErrorFragment,
      readListPageFragment,
      getListPageTargets,
      updateIndustryContentTypeCounts,
      isSameListPage
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryPageView = api;
})(typeof window !== "undefined" ? window : globalThis);
