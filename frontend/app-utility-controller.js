(function initWikiAppUtilityController(global) {
  function escapeAttributeValue(value, cssApi = global.CSS) {
    const text = String(value ?? "");
    if (cssApi?.escape) return cssApi.escape(text);
    return text.replace(/["\\\n\r\f]/g, char => {
      if (char === '"' || char === "\\") return "\\" + char;
      return "\\" + char.codePointAt(0).toString(16) + " ";
    });
  }

  function create(deps = {}) {
    const {
      query = () => null,
      apiBase = "",
      apiClient = null,
      nowIso = () => new Date().toISOString(),
      dateNow = () => Date.now(),
      random = () => Math.random(),
      cssApi = global.CSS
    } = deps;

    function id(prefix) {
      return `${prefix}_${dateNow().toString(36)}_${random().toString(36).slice(2, 7)}`;
    }

    function apiPath(path) {
      return apiClient ? apiClient.path(path) : `${apiBase}${path}`;
    }

    function cssEscape(value) {
      return escapeAttributeValue(value, cssApi);
    }

    function readInputValue(selector) {
      const input = query(selector);
      if (!input) return "";
      if (input.type === "checkbox") return input.checked ? "1" : "0";
      return input.value.trim();
    }

    function formatTokenCount(value) {
      const count = Number(value || 0);
      if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
      if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
      return String(Math.round(count));
    }

    return {
      id,
      now: () => nowIso(),
      apiPath,
      cssEscape,
      readInputValue,
      formatTokenCount
    };
  }

  const api = { create, escapeAttributeValue };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppUtilityController = api;
})(typeof window !== "undefined" ? window : globalThis);
