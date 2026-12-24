(function initWikiAppEntrySourceFormatters(global) {
  function create(deps = {}) {
    const {
      formatDisplayTimestamp = () => ""
    } = deps;

    function entrySourceTypeLabel(row) {
      const { source, ref } = row || {};
      return String(ref?.typeLabel || source?.type || source?.channel || "其他").trim() || "其他";
    }

    function formatSourceTimestamp(value) {
      return formatDisplayTimestamp(value) || "";
    }

    function shortenCitationUrl(value, maxLength = 72) {
      const text = String(value || "").trim();
      if (text.length <= maxLength) return text;
      try {
        const url = new URL(text);
        const host = url.host;
        const path = `${url.pathname || ""}${url.search || ""}${url.hash || ""}`;
        const pathBudget = Math.max(10, maxLength - host.length - 1);
        const head = Math.max(8, Math.floor(pathBudget * 0.62));
        const tail = Math.max(5, pathBudget - head - 3);
        const suffix = path.length > pathBudget ? `${path.slice(0, head)}...${path.slice(-tail)}` : path;
        const compact = `${host}${suffix}`;
        return compact.length <= maxLength ? compact : `${compact.slice(0, Math.max(12, maxLength - 17))}...${compact.slice(-14)}`;
      } catch {
        return `${text.slice(0, Math.max(12, maxLength - 21))}...${text.slice(-18)}`;
      }
    }

    function browserFileDownloadUrl(source) {
      const file = source?.uploadedFile || {};
      const text = file.text || source?.parsedText || "";
      const mime = file.type || "text/plain";
      return `data:${encodeURIComponent(mime)};charset=utf-8,${encodeURIComponent(text)}`;
    }

    return { entrySourceTypeLabel, formatSourceTimestamp, shortenCitationUrl, browserFileDownloadUrl };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEntrySourceFormatters = api;
})(typeof window !== "undefined" ? window : globalThis);
