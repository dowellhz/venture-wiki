(function initWikiIngestSupportView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      escapeHtml = (value) => String(value || "")
    } = deps;

    function renderUploaderSuggestions(uploaders = []) {
      const list = query("#uploaderSuggestions");
      if (!list) return;
      list.innerHTML = uploaders.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
    }

    function hydrateUploaderInput(value) {
      const input = query("#uploaderInput");
      if (input) input.value = value;
    }

    return { renderUploaderSuggestions, hydrateUploaderInput };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestSupportView = api;
})(typeof window !== "undefined" ? window : globalThis);
