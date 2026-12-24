(function initWikiEntryDetailPageView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      documentRef = global.document,
      escapeHtml = (value) => String(value || ""),
      renderBreadcrumb = () => "",
      getWikiDirectoryType = () => ""
    } = deps;

    function setArticlePanelMode(mode = "") {
      const panel = documentRef.querySelector(".article-panel");
      if (!panel) return;
      panel.classList.toggle("research-reader-panel", mode === "research-reader");
    }

    function renderMain(html = "") {
      const detail = query("#entryDetail");
      if (detail) detail.innerHTML = html;
    }

    function renderTrace(html = "") {
      const trace = query("#entryTrace");
      if (trace) trace.innerHTML = html;
    }

    function clearTrace() {
      renderTrace("");
    }

    function renderLoading(entryOrId) {
      const wikiDirectoryType = getWikiDirectoryType();
      const entry = entryOrId && typeof entryOrId === "object" ? entryOrId : null;
      const title = String(entry?.title || "").trim();
      const loadingText = title
        ? `正在加载“${title}”信息，请稍候。`
        : "正在加载条目信息，请稍候。";
      return `
        <article class="wiki-article">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: wikiDirectoryType || "公司", type: wikiDirectoryType || "公司" }])}
          <section class="wiki-section">
            <h3>正在加载详情</h3>
            <p class="muted-text">${escapeHtml(loadingText)}</p>
          </section>
        </article>
      `;
    }

    function renderReferencesPending() {
      renderTrace(`<div class="empty">正在整理来源引用...</div>`);
    }

    return {
      setArticlePanelMode,
      renderMain,
      renderTrace,
      clearTrace,
      renderLoading,
      renderReferencesPending
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPageView = api;
})(typeof window !== "undefined" ? window : globalThis);
