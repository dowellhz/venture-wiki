(function initWikiDirectoryPageState(global) {
  const STATUS = Object.freeze({
    IDLE: "idle",
    LOADING: "loading",
    READY: "ready",
    EMPTY: "empty",
    ERROR: "error"
  });

  function createDirectoryPageState(input = {}) {
    const page = input.page || null;
    const status = normalizeDirectoryPageStatus(input.status, page, input.error);
    return {
      status,
      page,
      route: input.route || null,
      source: input.source || "",
      requestId: input.requestId || "",
      error: input.error || null
    };
  }

  function normalizeDirectoryPageStatus(status, page, error) {
    const normalized = String(status || "").trim();
    if (Object.values(STATUS).includes(normalized)) return normalized;
    if (error) return STATUS.ERROR;
    if (!page) return STATUS.LOADING;
    const total = Number.parseInt(page.total, 10) || 0;
    const pageEntries = Array.isArray(page.pageEntries) ? page.pageEntries : [];
    return total > 0 || pageEntries.length > 0 ? STATUS.READY : STATUS.EMPTY;
  }

  function isReadyDirectoryPageState(state = {}) {
    return state.status === STATUS.READY || state.status === STATUS.EMPTY;
  }

  function createDirectoryRouteKey(route = {}) {
    return [
      route.type || "",
      route.layout || "",
      route.level1 || "",
      route.level2 || "",
      Number.parseInt(route.page, 10) || 1,
      Number.parseInt(route.pageSize, 10) || 10,
      route.graphNodeType || "",
      route.graphKey || "",
      route.graphLabel || "",
      route.contentType || "",
      normalizeRouteFilterKey(route.stageFilters),
      normalizeRouteFilterKey(route.categoryFilters)
    ].join("\u0001");
  }

  function normalizeRouteFilterKey(value) {
    return (Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean).sort().join("\u0002");
  }

  const api = {
    STATUS,
    createDirectoryPageState,
    normalizeDirectoryPageStatus,
    isReadyDirectoryPageState,
    createDirectoryRouteKey
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryPageState = api;
})(typeof window !== "undefined" ? window : globalThis);
