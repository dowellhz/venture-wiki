(function initWikiUsCompanyRadarViewModel(global) {
  const pageResourceStoreApi = typeof require === "function"
    ? require("../page-resource-store.js")
    : global.WikiPageResourceStore;
  const pageResourceStateApi = typeof require === "function"
    ? require("../page-resource-state-machine.js")
    : global.WikiPageResourceStateMachine;
  const directoryResourceStateApi = typeof require === "function"
    ? require("./directory-resource-state.js")
    : global.WikiUsCompanyDirectoryResourceState;
  const helpersApi = typeof require === "function"
    ? require("./radar-view-model-helpers.js")
    : global.WikiUsCompanyRadarViewModelHelpers;
  const resourceAccessApi = typeof require === "function"
    ? require("./radar-resource-access.js")
    : global.WikiUsCompanyRadarResourceAccess;
  const { createPageResourceStore } = pageResourceStoreApi || {};
  const { STATUS: PAGE_RESOURCE_STATUS } = pageResourceStateApi || {};
  const { createUsCompanyDirectoryResourceState } = directoryResourceStateApi || {};
  const { buildFallbackStatusFromState, normalizeDirectoryFilter, normalizeDirectoryLayout, normalizeRadarFilter, normalizeSearch } = helpersApi || {};

  function compareDirectoryActivity(directoryActivity, status, candidates) {
    const previous = directoryActivity || status?.candidates?.filter(item =>
      ["queued", "running"].includes(item.ingestStatus)) || [];
    const activeIds = new Set(candidates.map(item => item.ingestJobId || item.id));
    const completed = previous.some(item => !activeIds.has(item.ingestJobId || item.id));
    const changed = JSON.stringify(previous) !== JSON.stringify(candidates);
    return { changed, completed };
  }

  function create(deps = {}) {
    const { getState = () => ({}) } = deps;
    const resources = createPageResourceStore?.() || null;
    const radarStatusKey = "us-company-radar-status";

    let status = null;
    let directoryStatus = null;
    let directoryActivity = null;
    let actionResult = null;
    let hydrating = false;
    let directoryFilter = "all";
    let directoryLayout = "list";
    let directoryCategory = "";
    let directoryPage = 1;
    let radarFilter = "active";
    let directorySearch = "";
    let radarSearch = "";
    let selectedCompanyId = "";
    let selectedCompanyDetail = null;
    let selectedCompanyLoading = false, selectedCompanyLoadingTitle = "";
    let selectedCompanyError = "";
    const buildFallbackStatus = () => buildFallbackStatusFromState?.(getState) || {};
    const directoryResources = createUsCompanyDirectoryResourceState?.({
      resources,
      pageResourceStatus: PAGE_RESOURCE_STATUS,
      getStatus: () => directoryStatus,
      setStatus: (nextStatus) => { directoryStatus = nextStatus; }
    });
    const { getHydrationResource, getCompanyDetailResource } = resourceAccessApi.createRadarResourceAccess({
      resources,
      radarStatusKey,
      pageResourceStatus: PAGE_RESOURCE_STATUS,
      getHydrating: () => hydrating,
      getStatus: () => status,
      getSelectedCompanyId: () => selectedCompanyId,
      getSelectedCompanyLoading: () => selectedCompanyLoading,
      getSelectedCompanyDetail: () => selectedCompanyDetail,
      getSelectedCompanyError: () => selectedCompanyError
    });
    const directoryResourceAccess = resourceAccessApi.createDirectoryResourceAccess({
      directoryResources,
      getRenderState,
      setActionResult: (value) => { actionResult = value; }
    });

    function getRenderState() {
      return {
        status: status || buildFallbackStatus(),
        directoryStatus,
        directoryActivity,
        actionResult,
        hydrating: hydrating || Boolean(directoryResources?.isHydrating?.()),
        directoryFilter,
        directoryLayout,
        directoryCategory,
        directoryPage,
        radarFilter,
        directorySearch,
        radarSearch,
        selectedCompanyId,
        selectedCompanyDetail,
        selectedCompanyLoading,
        selectedCompanyLoadingTitle,
        selectedCompanyError
      };
    }

    function shouldHydrate({ currentView = "", apiBase = "" } = {}) {
      const resource = getHydrationResource();
      return ["us", "us-radar"].includes(currentView)
        && Boolean(apiBase)
        && !status
        && resource.status !== PAGE_RESOURCE_STATUS.LOADING_WITHOUT_CACHE
        && resource.status !== PAGE_RESOURCE_STATUS.REFRESHING_WITH_CACHE;
    }

    function beginHydration() {
      resources?.begin?.(radarStatusKey, { page: status, source: "us-company-radar" });
      hydrating = true;
    }

    function applyDirectoryActivity(candidates) {
      const { changed, completed } = compareDirectoryActivity(directoryActivity, status, candidates);
      directoryActivity = candidates;
      if (completed) directoryResources?.invalidate?.();
      return { changed, completed };
    }

    function applyHydratedStatus(payload) {
      status = payload && typeof payload === "object" ? payload : null;
      resources?.resolve?.(radarStatusKey, status, {
        requestId: resources?.get?.(radarStatusKey)?.requestId,
        source: "us-company-radar"
      });
      hydrating = false;
      return getRenderState();
    }

    function failHydration(error) {
      actionResult = { ok: false, error: `读取 US radar 状态失败：${error?.message || error || "未知错误"}` };
      resources?.reject?.(radarStatusKey, error, {
        requestId: resources?.get?.(radarStatusKey)?.requestId,
        source: "us-company-radar"
      });
      hydrating = false;
      return getRenderState();
    }

    function beginAction(action = "") {
      actionResult = action ? { pending: true, action } : { pending: true };
      return getRenderState();
    }

    function applyActionStatus(payload, message = "操作完成") {
      status = payload && typeof payload === "object" ? payload : null;
      actionResult = { ok: true, message: status?.message || message, searchTest: status?.searchTest || null };
      return getRenderState();
    }

    function failAction(error) {
      actionResult = { ok: false, error: error?.message || String(error || "操作失败") };
      return getRenderState();
    }

    function setDirectoryFilter(value = "all") {
      directoryFilter = normalizeDirectoryFilter(value);
      return setDirectoryPage(1);
    }

    function setDirectoryLayout(value = "list") {
      directoryLayout = normalizeDirectoryLayout(value);
      if (directoryLayout === "cards") directoryCategory = "";
      return setDirectoryPage(1);
    }

    function setDirectoryCategory(value = "") {
      directoryCategory = String(value || "").trim().slice(0, 80);
      directoryLayout = "list";
      return setDirectoryPage(1);
    }

    function setDirectoryPage(value = 1) {
      directoryPage = Math.max(1, Number.parseInt(value, 10) || 1);
      directoryResources?.invalidate?.();
      return getRenderState();
    }

    function setRadarFilter(value = "active") {
      radarFilter = normalizeRadarFilter(value);
      return getRenderState();
    }

    function setDirectorySearch(value = "") {
      directorySearch = normalizeSearch(value);
      return setDirectoryPage(1);
    }

    function applyDirectoryRoute(route = {}) {
      directoryFilter = normalizeDirectoryFilter(route.filter || "all");
      directoryLayout = normalizeDirectoryLayout(route.layout || "list");
      directoryCategory = String(route.category || "").trim().slice(0, 80);
      if (directoryCategory) directoryLayout = "list";
      directorySearch = normalizeSearch(route.search || route.q || "");
      return setDirectoryPage(route.page);
    }

    function beginCompanyDetail(companyId = "", options = {}) {
      selectedCompanyId = String(companyId || "").trim();
      const cached = selectedCompanyId ? resources?.get?.(companyDetailKey(selectedCompanyId))?.page || null : null;
      selectedCompanyDetail = cached;
      selectedCompanyLoadingTitle = String(options.loadingCompanyTitle || "").trim();
      selectedCompanyError = "";
      selectedCompanyLoading = Boolean(selectedCompanyId);
      if (selectedCompanyId) resources?.begin?.(companyDetailKey(selectedCompanyId), {
        page: cached,
        source: "us-company-detail"
      });
      return getRenderState();
    }

    function applyCompanyDetail(payload = null) {
      selectedCompanyDetail = payload && typeof payload === "object" ? payload : null;
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = "";
      if (payload?.company?.id) selectedCompanyId = payload.company.id;
      if (selectedCompanyId) resources?.resolve?.(companyDetailKey(selectedCompanyId), selectedCompanyDetail, {
        requestId: resources?.get?.(companyDetailKey(selectedCompanyId))?.requestId,
        source: "us-company-detail"
      });
      return getRenderState();
    }

    function failCompanyDetail(error) {
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = error?.message || String(error || "US 公司详情加载失败");
      if (selectedCompanyId) resources?.reject?.(companyDetailKey(selectedCompanyId), error, {
        requestId: resources?.get?.(companyDetailKey(selectedCompanyId))?.requestId,
        source: "us-company-detail"
      });
      return getRenderState();
    }

    function clearCompanyDetail() {
      if (selectedCompanyId) resources?.reset?.(companyDetailKey(selectedCompanyId));
      selectedCompanyId = "";
      selectedCompanyDetail = null;
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = "";
      return getRenderState();
    }

    function setRadarSearch(value = "") {
      radarSearch = normalizeSearch(value);
      return getRenderState();
    }

    return {
      getRenderState,
      getHydrationResource,
      ...directoryResourceAccess,
      getCompanyDetailResource,
      shouldHydrate,
      beginHydration,
      applyDirectoryActivity,
      applyHydratedStatus,
      failHydration,
      beginAction,
      applyActionStatus,
      failAction,
      setDirectoryFilter,
      setDirectoryLayout,
      setDirectoryCategory,
      setDirectoryPage,
      setDirectorySearch,
      applyDirectoryRoute,
      beginCompanyDetail,
      applyCompanyDetail,
      failCompanyDetail,
      clearCompanyDetail,
      setRadarFilter,
      setRadarSearch
    };
  }

  const { companyDetailKey } = resourceAccessApi;

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
