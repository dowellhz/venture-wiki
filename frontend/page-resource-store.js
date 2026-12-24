(function initWikiPageResourceStore(global) {
  const stateMachine = typeof require === "function"
    ? require("./page-resource-state-machine.js")
    : global.WikiPageResourceStateMachine;
  const { EVENTS, createPageResourceState, reducePageResourceState } = stateMachine || {};

  function createPageResourceStore(deps = {}) {
    const { nowIso = () => new Date().toISOString() } = deps;
    const resources = new Map();
    let sequence = 0;

    function get(key) {
      const id = normalizeKey(key);
      return resources.get(id) || createPageResourceState({ key: id });
    }

    function begin(key, options = {}) {
      const id = normalizeKey(key);
      const current = get(id);
      const cachedPage = options.page === undefined ? current.page : options.page;
      const requestId = String(options.requestId || `${id}:${++sequence}`);
      const routeChanged = current.key !== id || JSON.stringify(current.route || null) !== JSON.stringify(options.route || null);
      const base = routeChanged
        ? reducePageResourceState(current, {
            type: EVENTS.ROUTE_CHANGED,
            key: id,
            route: options.route || null,
            page: cachedPage || null,
            source: options.source || current.source,
            requestId,
            updatedAt: nowIso()
          })
        : current;
      const state = reducePageResourceState(base, {
        type: EVENTS.REQUEST_STARTED,
        requestId,
        page: cachedPage || null,
        source: options.source || current.source,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function resolve(key, page, options = {}) {
      const id = normalizeKey(key);
      const current = get(id);
      if (!isCurrent(id, options.requestId)) return ignore(id, options);
      const state = reducePageResourceState(current, {
        type: EVENTS.REQUEST_SUCCEEDED,
        requestId: options.requestId || current.requestId,
        page,
        source: options.source || current.source,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function reject(key, error, options = {}) {
      const id = normalizeKey(key);
      const current = get(id);
      if (!isCurrent(id, options.requestId)) return ignore(id, options);
      const state = reducePageResourceState(current, {
        type: EVENTS.REQUEST_FAILED,
        requestId: options.requestId || current.requestId,
        page: options.page === undefined ? current.page : options.page,
        source: options.source || current.source,
        error,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function set(key, state = {}) {
      const id = normalizeKey(key);
      const next = createPageResourceState({ ...state, key: id, updatedAt: state.updatedAt || nowIso() });
      resources.set(id, next);
      return next;
    }

    function ignore(key, options = {}) {
      const id = normalizeKey(key);
      const current = get(id);
      const ignored = reducePageResourceState(current, {
        type: EVENTS.REQUEST_IGNORED,
        requestId: options.requestId || "",
        updatedAt: nowIso()
      });
      return { ...ignored, status: current.status, page: current.page, error: current.error, lastEvent: EVENTS.REQUEST_IGNORED };
    }

    function isCurrent(key, requestId) {
      const id = normalizeKey(key);
      const current = get(id);
      return Boolean(id && requestId && current.requestId === String(requestId));
    }

    function reset(key) {
      const id = normalizeKey(key);
      if (id) resources.delete(id);
      return createPageResourceState({ key: id });
    }

    return { get, begin, resolve, reject, set, reset, isCurrent };
  }

  function normalizeKey(key) {
    return String(key || "").trim();
  }

  const api = { createPageResourceStore };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPageResourceStore = api;
})(typeof window !== "undefined" ? window : globalThis);
