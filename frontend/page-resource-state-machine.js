(function initWikiPageResourceStateMachine(global) {
  const STATUS = Object.freeze({
    IDLE: "idle",
    LOADING_WITHOUT_CACHE: "loading_without_cache",
    REFRESHING_WITH_CACHE: "refreshing_with_cache",
    READY: "ready",
    EMPTY: "empty",
    ERROR_WITHOUT_CACHE: "error_without_cache",
    ERROR_WITH_CACHE: "error_with_cache",
    STALE_IGNORED: "stale_ignored"
  });

  const EVENTS = Object.freeze({
    ROUTE_CHANGED: "routeChanged",
    CACHE_HIT: "cacheHit",
    REQUEST_STARTED: "requestStarted",
    REQUEST_SUCCEEDED: "requestSucceeded",
    REQUEST_FAILED: "requestFailed",
    REQUEST_IGNORED: "requestIgnored",
    PAGE_INVALIDATED: "pageInvalidated"
  });

  function createPageResourceState(input = {}) {
    const page = input.page === undefined ? null : input.page;
    const status = normalizeStatus(input.status, page, input.error);
    return {
      key: String(input.key || "").trim(),
      route: input.route || null,
      status,
      page,
      error: input.error || null,
      source: String(input.source || "").trim(),
      requestId: String(input.requestId || "").trim(),
      updatedAt: input.updatedAt || "",
      lastEvent: String(input.lastEvent || "").trim()
    };
  }

  function reducePageResourceState(current = createPageResourceState(), event = {}) {
    const type = String(event.type || "").trim();
    if (type === EVENTS.ROUTE_CHANGED) {
      return createPageResourceState({
        key: event.key,
        route: event.route || null,
        page: event.page === undefined ? null : event.page,
        source: event.source || "",
        requestId: event.requestId || "",
        status: event.page ? statusForPage(event.page) : STATUS.IDLE,
        updatedAt: event.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.CACHE_HIT) {
      return createPageResourceState({
        ...current,
        page: event.page || current.page,
        source: event.source || "cache",
        status: statusForPage(event.page || current.page),
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.REQUEST_STARTED) {
      const page = event.page === undefined ? current.page : event.page;
      return createPageResourceState({
        ...current,
        page,
        requestId: event.requestId || current.requestId,
        source: event.source || current.source,
        status: page ? STATUS.REFRESHING_WITH_CACHE : STATUS.LOADING_WITHOUT_CACHE,
        error: null,
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.REQUEST_SUCCEEDED) {
      const page = event.page || null;
      return createPageResourceState({
        ...current,
        page,
        requestId: event.requestId || current.requestId,
        source: event.source || current.source,
        status: statusForPage(page),
        error: null,
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.REQUEST_FAILED) {
      const page = event.page === undefined ? current.page : event.page;
      return createPageResourceState({
        ...current,
        page,
        requestId: event.requestId || current.requestId,
        source: event.source || current.source,
        error: event.error || current.error,
        status: page ? STATUS.ERROR_WITH_CACHE : STATUS.ERROR_WITHOUT_CACHE,
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.REQUEST_IGNORED) {
      return createPageResourceState({
        ...current,
        status: STATUS.STALE_IGNORED,
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    if (type === EVENTS.PAGE_INVALIDATED) {
      return createPageResourceState({
        ...current,
        page: null,
        error: null,
        status: STATUS.IDLE,
        updatedAt: event.updatedAt || current.updatedAt,
        lastEvent: type
      });
    }
    return createPageResourceState(current);
  }

  function normalizeStatus(status, page, error) {
    const normalized = String(status || "").trim();
    if (Object.values(STATUS).includes(normalized)) return normalized;
    if (error) return page ? STATUS.ERROR_WITH_CACHE : STATUS.ERROR_WITHOUT_CACHE;
    return page ? statusForPage(page) : STATUS.IDLE;
  }

  function statusForPage(page) {
    if (!page) return STATUS.EMPTY;
    const hasDirectoryShape = Object.hasOwn(page, "total") || Object.hasOwn(page, "pageEntries") || Object.hasOwn(page, "entries");
    if (!hasDirectoryShape) return STATUS.READY;
    const pageEntries = Array.isArray(page.pageEntries) ? page.pageEntries : Array.isArray(page.entries) ? page.entries : [];
    const total = Number.parseInt(page.total, 10) || 0;
    return total > 0 || pageEntries.length > 0 ? STATUS.READY : STATUS.EMPTY;
  }

  function hasDisplayPage(state = {}) {
    return Boolean(state.page) && ![STATUS.LOADING_WITHOUT_CACHE, STATUS.ERROR_WITHOUT_CACHE, STATUS.IDLE].includes(state.status);
  }

  function shouldRenderFullLoading(state = {}) {
    return state.status === STATUS.LOADING_WITHOUT_CACHE;
  }

  function shouldReplaceWithResult(state = {}) {
    return [STATUS.READY, STATUS.EMPTY, STATUS.ERROR_WITHOUT_CACHE, STATUS.ERROR_WITH_CACHE].includes(state.status);
  }

  const api = {
    STATUS,
    EVENTS,
    createPageResourceState,
    reducePageResourceState,
    hasDisplayPage,
    shouldRenderFullLoading,
    shouldReplaceWithResult
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPageResourceStateMachine = api;
})(typeof window !== "undefined" ? window : globalThis);
