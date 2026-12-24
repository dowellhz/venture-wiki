(function initWikiIndustryCompanyMapView(global) {
  const iconApi = global.WikiContentTypeIcon || (typeof require !== "undefined" ? require("./content-type-icon.js") : {});

  function create({ escapeHtml = (value) => String(value || "") } = {}) {
    function buildItems(payload = {}) {
      const relations = [...(payload.outgoing || []), ...(payload.incoming || [])];
      const byTarget = new Map();
      for (const relation of relations) {
        const target = relation?.target || {};
        if (target.type !== "company" || !target.refId || !["wiki_entry", "us_company"].includes(target.refType)) continue;
        const evidenceCount = Number(relation.evidenceCount || relation.evidence?.length || 0);
        if (evidenceCount < 2) continue;
        const current = byTarget.get(`${target.refType}:${target.refId}`);
        const item = {
          id: target.refId,
          title: target.label || target.refId,
          refType: target.refType,
          evidenceCount,
          supportCount: Number(relation.supportCount || 0),
          confidence: Number(relation.confidence || 0)
        };
        if (!current || rank(item) > rank(current)) byTarget.set(`${target.refType}:${target.refId}`, item);
      }
      return Array.from(byTarget.values())
        .sort((left, right) => rank(right) - rank(left) || left.title.localeCompare(right.title, "zh-Hans-CN"))
        .slice(0, 20);
    }

    function render(entry = {}, payload = {}) {
      if (entry?.type !== "行业") return "";
      const items = buildItems(payload);
      if (!items.length) return "";
      return `
        <section class="wiki-section industry-company-map-section" id="industry-companies">
          <div class="section-title-row">
            <h3>行业公司</h3>
            <span class="count-pill">${escapeHtml(String(items.length))}</span>
          </div>
          <div class="company-similarity-list">
            ${items.map(renderItem).join("")}
          </div>
        </section>
      `;
    }

    function renderItem(item) {
      const action = item.refType === "us_company"
        ? `data-us-company="${escapeHtml(item.id)}" data-us-company-title="${escapeHtml(item.title)}"`
        : `data-entry="${escapeHtml(item.id)}" data-entry-title="${escapeHtml(item.title)}"`;
      return `
        <button class="company-similarity-item" type="button" ${action} title="打开${escapeHtml(item.title)}">
          ${iconApi.renderContentTypeIcon?.("company") || ""}
          <strong>${escapeHtml(item.title)}</strong>
        </button>
      `;
    }

    return { buildItems, render };
  }

  function rank(item = {}) {
    return Number(item.supportCount || 0) * 20
      + Number(item.evidenceCount || 0) * 5
      + Number(item.confidence || 0) * 10;
  }

  const api = { create, rank };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIndustryCompanyMapView = api;
})(typeof window !== "undefined" ? window : globalThis);
