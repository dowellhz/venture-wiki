(function initWikiUsCompanyRadarResourceAccess(global) {
  function createRadarResourceAccess({ resources, radarStatusKey, pageResourceStatus, getHydrating, getStatus, getSelectedCompanyId, getSelectedCompanyLoading, getSelectedCompanyDetail, getSelectedCompanyError }) {
    return {
      getHydrationResource: () => {
        const state = resources?.get?.(radarStatusKey) || {
          status: getHydrating() ? pageResourceStatus.LOADING_WITHOUT_CACHE : pageResourceStatus.IDLE,
          page: getStatus(), error: null
        };
        return { ...state, data: state.page };
      },
      getCompanyDetailResource: (companyId = getSelectedCompanyId()) => {
        const id = String(companyId || "").trim();
        if (!id) return { status: "idle", data: null, error: null };
        const state = resources?.get?.(companyDetailKey(id)) || {
          status: getSelectedCompanyLoading() ? pageResourceStatus.LOADING_WITHOUT_CACHE : pageResourceStatus.IDLE,
          page: getSelectedCompanyDetail(), data: getSelectedCompanyDetail(), error: getSelectedCompanyError() || null
        };
        return { ...state, data: state.page };
      }
    };
  }

  function createDirectoryResourceAccess({ directoryResources, getRenderState, setActionResult }) {
    return {
      getDirectoryResource: (resourceKey = "") => directoryResources?.getResource?.(resourceKey) || { status: "idle", data: null, error: null },
      shouldHydrateDirectory: ({ currentView = "", apiBase = "", resourceKey = "" } = {}) => Boolean(directoryResources?.shouldHydrate?.({ currentView, apiBase, resourceKey })),
      beginDirectoryHydration: (resourceKey = "") => directoryResources?.begin?.(resourceKey),
      applyHydratedDirectory: (payload, resourceKey = "") => {
        directoryResources?.apply?.(payload, resourceKey);
        return getRenderState();
      },
      failDirectoryHydration: (error, resourceKey = "") => {
        setActionResult({ ok: false, error: `读取 US 公司目录失败：${error?.message || error || "未知错误"}` });
        directoryResources?.fail?.(error, resourceKey);
        return getRenderState();
      }
    };
  }

  function companyDetailKey(companyId = "") {
    return `us-company-detail:${String(companyId || "").trim()}`;
  }

  const api = { createRadarResourceAccess, createDirectoryResourceAccess, companyDetailKey };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarResourceAccess = api;
})(typeof window !== "undefined" ? window : globalThis);
