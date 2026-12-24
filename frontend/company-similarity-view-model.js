(function initWikiCompanySimilarityViewModel(global) {
  function create() {
    function normalizeItems(payload = {}) {
      return (Array.isArray(payload.items) ? payload.items : []).map((item) => ({
        id: item.company?.id || "",
        title: item.company?.title || "",
        refType: String(item.company?.refType || payload.refType || "wiki_entry"),
        matchPercent: Math.max(0, Math.min(100, Number(item.matchPercent ?? item.scorePercent ?? 0))),
        feedbackDecision: String(item.feedback?.decision || "")
      })).filter((item) => item.id && item.title && item.matchPercent >= 60);
    }

    function normalizeState(payload = {}) {
      return {
        items: normalizeItems(payload),
        recommendationStatus: String(payload.recommendationStatus || ""),
        missingFields: (Array.isArray(payload.missingFields) ? payload.missingFields : [])
          .map((field) => String(field || "").trim())
          .filter(Boolean)
      };
    }

    return { normalizeItems, normalizeState };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanySimilarityViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
