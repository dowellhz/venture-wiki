(function initWikiUsCompanyDirectoryResourceState(global) {
  function createUsCompanyDirectoryResourceState({
    resources = null,
    pageResourceStatus = {},
    getStatus = () => null,
    setStatus = () => {},
    buildFallbackStatus = () => ({})
  } = {}) {
    let hydrating = false;
    let resourceKey = "";
    let pendingResourceKey = "";
    let controller = null;

    function shouldHydrate({ currentView = "", apiBase = "", resourceKey: nextKey = "" } = {}) {
      const key = String(nextKey || "").trim();
      const resource = getResource(key);
      return currentView === "us"
        && Boolean(apiBase)
        && Boolean(key)
        && resourceKey !== key
        && resource.status !== pageResourceStatus.LOADING_WITHOUT_CACHE
        && resource.status !== pageResourceStatus.REFRESHING_WITH_CACHE;
    }

    function begin(nextKey = "") {
      const key = String(nextKey || "").trim();
      cancelPending();
      controller = new AbortController();
      pendingResourceKey = key;
      resources?.begin?.(directoryKey(key), { page: getStatus(), source: "us-company-directory" });
      hydrating = true;
      return controller.signal;
    }

    function apply(payload, nextKey = "") {
      const key = String(nextKey || "").trim();
      if (pendingResourceKey && key && pendingResourceKey !== key) return getStatus();
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const nextStatus = {
        ...(getStatus() || buildFallbackStatus()),
        directoryItems: items,
        directoryPagination: payload?.pagination || null,
        directoryTotal: Number(payload?.total || items.length) || 0,
        directoryMetrics: payload?.metrics || null,
        directoryCategoryFacets: Array.isArray(payload?.categoryFacets) ? payload.categoryFacets : [],
        directoryServerPaged: Boolean(payload?.pagination)
      };
      setStatus(nextStatus);
      resourceKey = key;
      controller = null;
      pendingResourceKey = "";
      resources?.resolve?.(directoryKey(key), nextStatus, {
        requestId: resources?.get?.(directoryKey(key))?.requestId,
        source: "us-company-directory"
      });
      hydrating = false;
      return nextStatus;
    }

    function fail(error, nextKey = "") {
      const key = String(nextKey || "").trim();
      pendingResourceKey = "";
      controller = null;
      resources?.reject?.(directoryKey(key), error, {
        requestId: resources?.get?.(directoryKey(key))?.requestId,
        source: "us-company-directory"
      });
      hydrating = false;
    }

    function cancelPending() {
      controller?.abort();
      controller = null;
      if (pendingResourceKey) resources?.reset?.(directoryKey(pendingResourceKey));
      pendingResourceKey = "";
      hydrating = false;
    }

    function invalidate() {
      cancelPending();
      resourceKey = "";
    }

    function isHydrating() {
      return hydrating;
    }

    function getResource(nextKey = resourceKey) {
      const key = String(nextKey || "").trim();
      const state = resources?.get?.(directoryKey(key)) || {
        status: hydrating ? pageResourceStatus.LOADING_WITHOUT_CACHE : pageResourceStatus.IDLE,
        page: getStatus(),
        error: null
      };
      return { ...state, data: state.page };
    }

    function directoryKey(nextKey = "") {
      return `us-company-directory:${String(nextKey || "").trim()}`;
    }

    return {
      apply,
      begin,
      fail,
      getResource,
      invalidate,
      isHydrating,
      shouldHydrate
    };
  }

  const api = { createUsCompanyDirectoryResourceState };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyDirectoryResourceState = api;
})(typeof window !== "undefined" ? window : globalThis);
