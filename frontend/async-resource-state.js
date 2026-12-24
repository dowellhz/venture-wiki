(function initWikiAsyncResourceState(global) {
  const STATUS = Object.freeze({
    IDLE: "idle",
    LOADING: "loading",
    STALE: "stale",
    READY: "ready",
    ERROR: "error"
  });

  function createResourceState(input = {}) {
    const status = normalizeStatus(input.status, input);
    return {
      key: String(input.key || "").trim(),
      status,
      data: input.data === undefined ? null : input.data,
      error: input.error || null,
      source: String(input.source || "").trim(),
      requestId: String(input.requestId || "").trim(),
      updatedAt: input.updatedAt || ""
    };
  }

  function normalizeStatus(status, input = {}) {
    const normalized = String(status || "").trim();
    if (Object.values(STATUS).includes(normalized)) return normalized;
    if (input.error) return STATUS.ERROR;
    if (input.data !== undefined && input.data !== null) return STATUS.READY;
    return STATUS.IDLE;
  }

  function createResourceStore(deps = {}) {
    const { nowIso = () => new Date().toISOString() } = deps;
    const resources = new Map();
    let sequence = 0;

    function get(key) {
      const id = normalizeKey(key);
      return resources.get(id) || createResourceState({ key: id });
    }

    function begin(key, options = {}) {
      const id = normalizeKey(key);
      if (!id) return createResourceState();
      const current = get(id);
      const hasData = options.data !== undefined ? options.data !== null : current.data !== null;
      const data = options.data !== undefined ? options.data : current.data;
      const requestId = String(options.requestId || `${id}:${++sequence}`);
      const state = createResourceState({
        key: id,
        status: options.stale || hasData ? STATUS.STALE : STATUS.LOADING,
        data,
        source: options.source || current.source,
        requestId,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function resolve(key, data, options = {}) {
      const id = normalizeKey(key);
      if (!id) return createResourceState();
      const current = get(id);
      if (options.requestId && current.requestId && current.requestId !== String(options.requestId)) return current;
      const state = createResourceState({
        key: id,
        status: STATUS.READY,
        data,
        source: options.source || current.source,
        requestId: options.requestId || current.requestId,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function reject(key, error, options = {}) {
      const id = normalizeKey(key);
      if (!id) return createResourceState();
      const current = get(id);
      if (options.requestId && current.requestId && current.requestId !== String(options.requestId)) return current;
      const state = createResourceState({
        key: id,
        status: STATUS.ERROR,
        data: options.keepData === false ? null : current.data,
        error,
        source: options.source || current.source,
        requestId: options.requestId || current.requestId,
        updatedAt: nowIso()
      });
      resources.set(id, state);
      return state;
    }

    function set(key, input = {}) {
      const id = normalizeKey(key);
      if (!id) return createResourceState();
      const state = createResourceState({ ...input, key: id, updatedAt: input.updatedAt || nowIso() });
      resources.set(id, state);
      return state;
    }

    function reset(key) {
      const id = normalizeKey(key);
      if (id) resources.delete(id);
      return createResourceState({ key: id });
    }

    function isCurrent(key, requestId) {
      const id = normalizeKey(key);
      const current = get(id);
      return Boolean(id && requestId && current.requestId === String(requestId));
    }

    return { get, begin, resolve, reject, set, reset, isCurrent };
  }

  function toLoadedStatus(state = {}) {
    if (state.status === STATUS.READY || state.status === STATUS.STALE) return "loaded";
    if (state.status === STATUS.LOADING) return "loading";
    if (state.status === STATUS.ERROR) return "error";
    return "";
  }

  function normalizeKey(key) {
    return String(key || "").trim();
  }

  const api = { STATUS, createResourceState, createResourceStore, toLoadedStatus };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAsyncResourceState = api;
})(typeof window !== "undefined" ? window : globalThis);
