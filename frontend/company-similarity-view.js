(function initWikiCompanySimilarityView(global) {
  const iconApi = global.WikiContentTypeIcon || (typeof require !== "undefined" ? require("./content-type-icon.js") : {});

  function create({
    escapeHtml = (value) => String(value || "")
  } = {}) {
    function render(entry, {
      status = "idle",
      items = [],
      error = null,
      recommendationStatus = "",
      missingFields = []
    } = {}) {
      if (entry?.type !== "公司" || !entry.id) return "";
      if (status === "loading" || status === "idle") return shell(entry, "正在加载相似公司...");
      if (status === "error") return shell(entry, `相似公司加载失败：${error?.message || "未知错误"}`, "error");
      if (recommendationStatus === "insufficient_data") {
        const fields = (Array.isArray(missingFields) ? missingFields : []).join("、");
        return shell(entry, `暂无法计算：${fields ? `需要补充${fields}` : "公司结构化资料不足"}`);
      }
      if (!items.length) return "";
      return `
        <section class="wiki-section company-similarity-section" id="similar-companies" data-entry-id="${escapeHtml(entry.id)}">
          <div class="section-title-row">
            <h3>相似公司</h3>
            <span class="count-pill">${escapeHtml(String(items.length))}</span>
          </div>
          <div class="company-similarity-list">
            ${items.map(renderItem).join("")}
          </div>
        </section>
      `;
    }

    function renderItem(item) {
      const targetAttribute = item.refType === "us_company"
        ? `data-us-company="${escapeHtml(item.id)}" data-us-company-title="${escapeHtml(item.title)}"`
        : `data-entry="${escapeHtml(item.id)}"`;
      return `
        <button class="company-similarity-item" type="button" ${targetAttribute} aria-label="打开${escapeHtml(item.title)}公司档案">
          ${iconApi.renderContentTypeIcon?.("company") || ""}
          <strong>${escapeHtml(item.title)}</strong>
        </button>
      `;
    }

    function shell(entry, message, tone = "") {
      return `
        <section class="wiki-section company-similarity-section" id="similar-companies" data-entry-id="${escapeHtml(entry.id)}">
          <h3>相似公司</h3>
          <p class="muted${tone ? ` ${tone}` : ""}">${escapeHtml(message)}</p>
        </section>
      `;
    }

    return { render };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanySimilarityView = api;
})(typeof window !== "undefined" ? window : globalThis);
