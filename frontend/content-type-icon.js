(function initWikiContentTypeIcon(global) {
  const ICON_KIND_BY_TYPE = {
    company: "company",
    person: "person",
    report: "document",
    paper: "document",
    standard: "document",
    industry: "category",
    topic: "category",
    technology: "category",
    product: "category",
    customer_segment: "category"
  };

  const ICON_PATHS = {
    company: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-3"/><path d="M9 9h.01M9 13h.01M9 17h.01M15 13h.01M15 17h.01"/>',
    person: '<path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/>',
    document: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/>',
    category: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'
  };

  function renderContentTypeIcon(type = "") {
    const kind = ICON_KIND_BY_TYPE[String(type || "").trim().toLowerCase()] || "category";
    return `<span class="related-content-icon related-content-icon-${kind}" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_PATHS[kind]}</svg></span>`;
  }

  const api = { renderContentTypeIcon };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiContentTypeIcon = api;
})(typeof window !== "undefined" ? window : globalThis);
