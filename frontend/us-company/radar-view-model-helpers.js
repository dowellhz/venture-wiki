(function initWikiUsCompanyRadarViewModelHelpers(global) {
  function buildFallbackStatusFromState(getState = () => ({})) {
    const state = typeof getState === "function" ? getState() : {};
    const radar = state?.usCompanyRadar || {};
    return {
      config: radar.config || {},
      candidates: Array.isArray(radar.candidates) ? radar.candidates : [],
      runs: Array.isArray(radar.runs) ? radar.runs : [],
      metrics: {}
    };
  }

  function normalizeDirectoryFilter(value = "all") {
    const normalized = String(value || "all").trim();
    return ["all", "published", "linked"].includes(normalized) ? normalized : "all";
  }

  function normalizeDirectoryLayout(value = "list") {
    const normalized = String(value || "list").trim();
    return ["cards", "list"].includes(normalized) ? normalized : "list";
  }

  function normalizeRadarFilter(value = "active") {
    const normalized = String(value || "active").trim();
    return ["active", "latest", "all", "discovered", "enriched", "ready", "ingesting", "published", "linked", "archived", "failed"].includes(normalized) ? normalized : "active";
  }

  function normalizeSearch(value = "") {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
  }

  const api = { buildFallbackStatusFromState, normalizeDirectoryFilter, normalizeDirectoryLayout, normalizeRadarFilter, normalizeSearch };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarViewModelHelpers = api;
})(typeof window !== "undefined" ? window : globalThis);
