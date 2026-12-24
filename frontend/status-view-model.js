(function initWikiStatusViewModel(global) {
  const resourceApi = typeof require === "function"
    ? require("./async-resource-state.js")
    : global.WikiAsyncResourceState;
  const { createResourceStore } = resourceApi || {};

  function create(deps = {}) {
    const { nowIso = () => new Date().toISOString() } = deps;
    const hydrationResources = createResourceStore?.({ nowIso }) || null;
    const resourceKey = "system-status";
    let state = {
      status: null,
      operations: null,
      operationFilter: { source: "", state: "" },
      loading: false,
      error: "",
      hydratedAt: ""
    };

    function getState() {
      return { ...state };
    }

    function beginHydration() {
      const currentPayload = toPayload(state);
      const hasPayload = Boolean(currentPayload.status || currentPayload.operations);
      hydrationResources?.begin?.(resourceKey, { data: hasPayload ? currentPayload : null, source: "status" });
      state = { ...state, loading: true, error: "" };
      return getState();
    }

    function applyPayload(payload = {}) {
      hydrationResources?.resolve?.(resourceKey, payload, { source: "status" });
      state = {
        ...state,
        status: payload.status || null,
        operations: mergeOperationDetails(payload.operations, state.operations),
        loading: false,
        error: "",
        hydratedAt: nowIso()
      };
      return getState();
    }

    function applyOperationRun(run = {}) {
      const runs = Array.isArray(state.operations?.runs) ? state.operations.runs : [];
      const id = String(run.id || "");
      if (!id) return getState();
      state = {
        ...state,
        operations: {
          ...(state.operations || {}),
          runs: runs.map((item) => item.id === id
            ? { ...item, ...run, detailLoaded: true }
            : item)
        }
      };
      return getState();
    }

    function setOperationFilter(patch = {}) {
      state = {
        ...state,
        operationFilter: {
          ...state.operationFilter,
          ...(Object.prototype.hasOwnProperty.call(patch, "source")
            ? { source: normalizeFilter(patch.source) }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(patch, "state")
            ? { state: normalizeFilter(patch.state) }
            : {})
        }
      };
      return getState();
    }

    function setOperationActionState(runId, value = {}) {
      const id = String(runId || "").trim();
      if (!id) return getState();
      const runs = Array.isArray(state.operations?.runs) ? state.operations.runs : [];
      state = {
        ...state,
        operations: {
          ...(state.operations || {}),
          runs: runs.map((run) => run.id === id
            ? {
                ...run,
                actionState: {
                  actionId: normalizeFilter(value.actionId),
                  status: normalizeFilter(value.status),
                  message: String(value.message || "").trim().slice(0, 500)
                }
              }
            : run)
        }
      };
      return getState();
    }

    function failHydration(error) {
      hydrationResources?.reject?.(resourceKey, error, { source: "status" });
      state = {
        ...state,
        loading: false,
        error: error?.message || String(error || "") || "系统状态读取失败"
      };
      return getState();
    }

    function shouldHydrate(options = {}) {
      const { apiBase = "", refresh = false } = options;
      const resource = getHydrationResource();
      return Boolean(apiBase)
        && (Boolean(refresh) || !state.status || !state.operations)
        && resource.status !== "loading"
        && resource.status !== "stale";
    }

    function getHydrationResource() {
      return hydrationResources?.get?.(resourceKey) || { status: state.loading ? "loading" : "idle", data: toPayload(state), error: state.error || null };
    }

    function toPayload(value = {}) {
      return {
        status: value.status || null,
        operations: value.operations || null
      };
    }

    return {
      getState,
      getHydrationResource,
      beginHydration,
      applyPayload,
      applyOperationRun,
      failHydration,
      setOperationActionState,
      setOperationFilter,
      shouldHydrate
    };
  }

  function mergeOperationDetails(incoming = null, current = null) {
    if (!incoming || !Array.isArray(incoming.runs)) return incoming;
    const preserved = new Map((Array.isArray(current?.runs) ? current.runs : [])
      .filter((run) => run.detailLoaded || run.actionState)
      .map((run) => [run.id, run]));
    return {
      ...incoming,
      runs: incoming.runs.map((run) => {
        const previous = preserved.get(run.id);
        if (!previous) return run;
        return {
          ...previous,
          ...run,
          ...(previous.detailLoaded ? {
            events: Array.isArray(run.events) && run.events.length ? run.events : previous.events,
            metrics: Object.keys(run.metrics || {}).length ? run.metrics : previous.metrics,
            detailLoaded: true
          } : {}),
          ...(previous.actionState ? { actionState: previous.actionState } : {})
        };
      })
    };
  }

  function normalizeFilter(value) {
    return String(value || "").trim().slice(0, 80);
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiStatusViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
