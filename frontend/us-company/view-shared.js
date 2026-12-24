(function initWikiUsCompanyViewShared(global) {
  const taxonomy = global.WikiUsCompanyTaxonomy || (typeof require !== "undefined" ? require("../../us-company/taxonomy.js") : {});
  const statusLabels = global.WikiUsCompanyStatusLabels || (typeof require !== "undefined" ? require("./status-labels.js") : {});
  const US_COMPANY_LEVEL1_CATEGORIES = taxonomy.US_COMPANY_DIRECTORY_CATEGORIES || taxonomy.US_COMPANY_LEVEL1_CATEGORIES || [];
  const candidateMainStatusText = statusLabels.candidateMainStatusText || ((status) => String(status || "discovered"));
  const ingestStatusText = statusLabels.ingestStatusText || ((item = {}) => `入库${item.ingestStatus || ""}`);

  function renderOption(value, label, current, escapeHtml) {
    return `<option value="${escapeHtml(value)}"${String(current) === String(value) ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }

  function formatShortDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toISOString().slice(0, 10);
  }

  function shortUrl(value) {
    try {
      const url = new URL(value);
      return url.hostname.replace(/^www\./, "");
    } catch {
      return value;
    }
  }

  function formatEvidenceValue(value) {
    if (Array.isArray(value)) return value.join(", ");
    if (value && typeof value === "object") return JSON.stringify(value);
    return String(value || "");
  }

  function escapeHtmlAttribute(value = "") {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function formatUsCompanyBasicInfoValue(label = "", value = "", escapeHtml) {
    if (!isUsCompanyWebsiteLinkField(label)) return escapeHtml(value);
    const text = String(value || "").trim();
    if (!text) return "";
    return text
      .split(/\s*(?:[,，、；;]|\s+)\s*/)
      .filter(Boolean)
      .map((part) => {
        const url = normalizeUsCompanyHttpUrl(part);
        if (!url) return escapeHtml(part);
        return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>`;
      })
      .join("、");
  }

  function normalizeUsCompanyHttpUrl(value = "") {
    const text = String(value || "").trim().replace(/[).,，。；;]+$/g, "");
    if (/^https?:\/\//i.test(text)) return text;
    if (/^(?:www\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(text)) return `https://${text}`;
    return "";
  }

  function isUsCompanyWebsiteLinkField(label = "") {
    return /^(?:官网\s*\/\s*产品链接|官网\/产品链接|官网|产品链接)$/i.test(String(label || "").trim());
  }

  const api = {
    US_COMPANY_LEVEL1_CATEGORIES,
    candidateMainStatusText,
    escapeHtmlAttribute,
    formatEvidenceValue,
    formatShortDate,
    formatUsCompanyBasicInfoValue,
    ingestStatusText,
    renderOption,
    shortUrl
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewShared = api;
})(typeof window !== "undefined" ? window : globalThis);
