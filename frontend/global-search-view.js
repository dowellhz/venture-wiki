(function initWikiGlobalSearchView(global) {
  function renderGlobalSearchMain({ query = "", searchState = {}, escapeHtml }) {
    const safe = typeof escapeHtml === "function" ? escapeHtml : defaultEscapeHtml;
    const results = searchState.query === query ? searchState.results || [] : [];
    const modeLabel = searchState.pending ? "全文匹配 · 正在补充向量结果"
      : searchState.error ? "全文匹配 · 向量结果未加载" : searchModeLabel(searchState.mode);
    if ((searchState.pending && !results.length) || searchState.query !== query) {
      return `
        <section class="wiki-search-panel vector-search-panel">
          <div class="panel-head wiki-search-head">
            <div>
              <h3>向量搜索</h3>
              <p>正在检索：${safe(query)}</p>
            </div>
            <span class="wiki-search-mode">向量召回中</span>
          </div>
          <div class="wiki-search-loading">正在检索向量库和全文索引...</div>
        </section>
      `;
    }
    if (searchState.error && !results.length && searchState.query === query) {
      return `
        <section class="wiki-search-panel vector-search-panel">
          <div class="panel-head wiki-search-head">
            <div>
              <h3>向量搜索</h3>
              <p>${safe(query)}</p>
            </div>
            <span class="wiki-search-mode error">检索失败</span>
          </div>
          <div class="empty">${safe(searchState.error)}</div>
        </section>
      `;
    }
    return `
      <section class="wiki-search-panel vector-search-panel">
        <div class="panel-head wiki-search-head">
          <div>
            <h3>向量搜索</h3>
            <p>${safe(query)}</p>
          </div>
          <span class="wiki-search-mode">${safe(modeLabel)} · ${results.length} 条</span>
        </div>
        ${results.length ? `
          <div class="wiki-search-list">
            ${results.map((item) => {
              const entryId = item.entryId || item.id || "";
              const usCompanyId = item.usCompanyId || "";
              const score = formatSearchScore(item.score, item.scoreKind);
              const meta = [item.type, item.sourceTitle].filter(Boolean).join(" · ");
              const itemAttrs = usCompanyId
                ? `data-search-us-company="${safe(usCompanyId)}" data-us-company-title="${safe(item.title || "")}"`
                : entryId ? `data-search-entry="${safe(entryId)}" data-entry-title="${safe(item.title || "")}"` : "disabled";
              return `
              <button class="wiki-search-item" type="button" ${itemAttrs}>
                <span class="wiki-search-item-topline">
                  <span class="wiki-search-item-title">${safe(item.title || "匹配资料")}</span>
                  ${score ? `<span class="wiki-search-score">${safe(score)}</span>` : ""}
                </span>
                ${meta ? `<span class="wiki-search-item-meta">${safe(meta)}</span>` : ""}
                <span class="wiki-search-item-snippet">${safe(item.snippet || item.summary || "")}</span>
              </button>
            `;
            }).join("")}
          </div>
        ` : `<div class="empty">没有找到匹配条目</div>`}
      </section>
    `;
  }

  function searchModeLabel(mode = "") {
    if (mode === "vector") return "向量检索";
    if (mode === "vector+text") return "向量 + 全文";
    return "全文匹配";
  }

  function formatSearchScore(score, scoreKind = "") {
    const value = Number(score);
    if (!Number.isFinite(value) || value <= 0) return "";
    if (scoreKind === "rrf") return `融合 ${value.toFixed(3)}`;
    if (value <= 1) return `匹配 ${(value * 100).toFixed(0)}%`;
    return `匹配 ${value.toFixed(2)}`;
  }

  function defaultEscapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  global.WikiGlobalSearchView = {
    renderGlobalSearchMain,
    clearGlobalSearchResults(container) {
      if (!container) return;
      container.hidden = true;
      container.innerHTML = "";
    },
    searchModeLabel,
    formatSearchScore
  };
})(window);
