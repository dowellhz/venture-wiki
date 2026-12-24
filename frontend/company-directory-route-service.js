(function initWikiCompanyDirectoryRouteService(global) {
  const stateMachineApi = typeof require === "function"
    ? require("./page-resource-state-machine.js")
    : global.WikiPageResourceStateMachine;
  const storeApi = typeof require === "function"
    ? require("./page-resource-store.js")
    : global.WikiPageResourceStore;
  const { STATUS: ROUTE_STATUS, shouldRenderFullLoading } = stateMachineApi || {};
  const { createPageResourceStore } = storeApi || {};
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE, getDirectoryPageSize } = pagination;

  function create(deps = {}) {
    const {
      wikiDirectoryViewModel = {},
      getWikiDirectoryType = () => "",
      createDirectoryRouteKey = null
    } = deps;
    let activeRouteKey = "";
    let activeRouteRequestId = "";
    const routeResources = createPageResourceStore?.() || null;

    function beginRouteRequest(type = getWikiDirectoryType(), options = {}) {
      activeRouteKey = getRouteRequestKey(type);
      const hasCachedPage = Boolean(options.hasCachedPage || options.cachedPage);
      const route = type === "公司" ? getCompanyRouteState() : getTypeRouteState(type);
      const state = routeResources?.begin?.(activeRouteKey, {
        route: { type, ...route },
        page: hasCachedPage ? (options.cachedPage || getRouteStateByKey(activeRouteKey).page || null) : undefined,
        source: hasCachedPage ? "cache" : ""
      });
      activeRouteRequestId = state?.requestId || activeRouteKey;
      setRouteState(activeRouteKey, { ...state, type, requestKey: activeRouteKey });
      return activeRouteRequestId;
    }

    function isCurrentRouteRequest(requestId) {
      return Boolean(requestId)
        && activeRouteKey === getRouteRequestKey(getWikiDirectoryType())
        && (routeResources?.isCurrent?.(activeRouteKey, requestId) || requestId === activeRouteRequestId);
    }

    function completeRouteRequest(requestId, pageState = {}) {
      if (!isCurrentRouteRequest(requestId)) return false;
      if (pageState?.status === "error" || pageState?.error) {
        routeResources?.reject?.(activeRouteKey, pageState?.error || new Error("Route load failed"), {
          requestId,
          source: pageState?.source || "",
          page: pageState?.page
        });
      } else {
        routeResources?.resolve?.(activeRouteKey, pageState?.page || pageState || null, {
          requestId,
          source: pageState?.source || ""
        });
      }
      return true;
    }

    function getActiveRouteState() {
      return activeRouteKey ? getRouteStateByKey(activeRouteKey) : createIdleRouteState();
    }

    function getRouteState(type = getWikiDirectoryType()) {
      return getRouteStateByKey(getRouteRequestKey(type));
    }

    function shouldRenderLoadingShell(type = getWikiDirectoryType()) {
      const state = getRouteState(type);
      return shouldRenderFullLoading?.(state) || false;
    }

    function getRouteRequestKey(type = getWikiDirectoryType()) {
      if (type === "公司") {
        const route = getCompanyRouteState();
        return createDirectoryRouteKey?.({ type: "公司", ...route, pageSize: COMPANY_DIRECTORY_PAGE_SIZE }) || JSON.stringify({ type: "公司", ...route });
      }
      const route = getTypeRouteState(type);
      return createDirectoryRouteKey?.({ ...route, type, pageSize: route.pageSize || getDirectoryPageSize(type) }) || JSON.stringify({ ...route, type });
    }

    function isCompanyListRoute() {
      if (getWikiDirectoryType() !== "公司") return false;
      const route = getCompanyRouteState();
      return (route.layout || "") === "list" && !route.level1 && !route.level2;
    }

    function isCompanyDirectoryListRoute() {
      if (getWikiDirectoryType() !== "公司") return false;
      const route = getCompanyRouteState();
      return Boolean(route.level1 || route.level2 || (route.layout || "") === "list");
    }

    function isGenericTypeListRoute() {
      const type = String(getWikiDirectoryType() || "").trim();
      return Boolean(type && type !== "公司");
    }

    function getCompanyRouteState() {
      return typeof wikiDirectoryViewModel.getCompanyDirectoryRouteState === "function"
        ? wikiDirectoryViewModel.getCompanyDirectoryRouteState()
        : {};
    }

    function getTypeRouteState(type) {
      return wikiDirectoryViewModel.getTypeDirectoryRouteState?.(type) || { type, page: 1, pageSize: getDirectoryPageSize(type) };
    }

    function setRouteState(key, state) {
      if (!key) return createIdleRouteState();
      routeResources?.set?.(key, state);
      return getRouteStateByKey(key);
    }

    function getRouteStateByKey(key) {
      const state = routeResources?.get?.(key) || createIdleRouteState();
      const merged = { ...createIdleRouteState(), ...state, requestKey: key || state.requestId || "" };
      return { ...merged, data: merged.page };
    }

    function createIdleRouteState() {
      return { type: "", requestKey: "", status: ROUTE_STATUS.IDLE, source: "", error: null, page: null };
    }

    return {
      ROUTE_STATUS,
      beginRouteRequest,
      isCurrentRouteRequest,
      completeRouteRequest,
      getActiveRouteState,
      getRouteState,
      shouldRenderLoadingShell,
      getRouteRequestKey,
      isCompanyListRoute,
      isCompanyDirectoryListRoute,
      isGenericTypeListRoute
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryRouteService = api;
})(typeof window !== "undefined" ? window : globalThis);
