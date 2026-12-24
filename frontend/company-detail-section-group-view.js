(function initWikiCompanyDetailSectionGroupView(global) {
  const sectionOrder = global.WikiCompanyDetailSectionOrder
    || (typeof require !== "undefined" ? require("../shared/company-detail-section-order.js") : {});

  function buildSectionBlocks(entryType = "", sectionEntries = []) {
    const entries = Array.isArray(sectionEntries) ? sectionEntries : [];
    if (entryType !== "公司") return entries.map((entry) => ({ kind: "section", entry }));
    return sectionOrder.buildCompanyDetailSectionBlocks?.(entries)
      || entries.map((entry) => ({ kind: "section", entry }));
  }

  function renderGroupHeading(block = {}, options = {}) {
    const escapeHtml = options.escapeHtml || ((value) => String(value || ""));
    const idPrefix = String(options.idPrefix || "entry-section-group");
    const className = ["company-detail-section-group", options.className].filter(Boolean).join(" ");
    return `
      <div class="${className}" id="${escapeHtml(idPrefix)}-${escapeHtml(block.key)}">
        <h2>${escapeHtml(block.title)}</h2>
      </div>
    `;
  }

  const api = { buildSectionBlocks, renderGroupHeading };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDetailSectionGroupView = api;
})(typeof window !== "undefined" ? window : globalThis);
