(function initWikiFinancingRadarViewModel(global) {
  const resourceApi = typeof require === "function"
    ? require("./async-resource-state.js")
    : global.WikiAsyncResourceState;
  const { createResourceStore } = resourceApi || {};

  function create(deps = {}) {
    const {
      getState = () => ({}),
      getRuntimeConfig = () => ({}),
      setRuntimeConfig = () => {}
    } = deps;
    const resources = createResourceStore?.() || null;
    const radarStatusKey = "financing-radar-status";

    let status = null;
    let actionResult = null;
    let hydrating = false;
    let radarFilter = "active";

    function currentState() {
      const value = typeof getState === "function" ? getState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function currentRuntimeConfig() {
      const value = typeof getRuntimeConfig === "function" ? getRuntimeConfig() : {};
      return value && typeof value === "object" ? value : {};
    }

    function getRenderState() {
      return {
        status: status || buildFallbackStatus(),
        actionResult,
        hydrating,
        radarFilter
      };
    }

    function buildFallbackStatus() {
      const state = currentState();
      const radar = state.financingRadar || {};
      return {
        config: currentRuntimeConfig().financingRadar || {},
        candidates: Array.isArray(radar.candidates) ? radar.candidates : [],
        runs: Array.isArray(radar.runs) ? radar.runs : [],
        metrics: {}
      };
    }

    function shouldHydrate({ currentView = "", apiBase = "" } = {}) {
      const resource = getHydrationResource();
      return currentView === "radar"
        && Boolean(apiBase)
        && !status
        && resource.status !== "loading"
        && resource.status !== "stale";
    }

    function beginHydration() {
      resources?.begin?.(radarStatusKey, { data: status, source: "financing-radar" });
      hydrating = true;
    }

    function applyHydratedStatus(payload) {
      status = payload && typeof payload === "object" ? payload : null;
      resources?.resolve?.(radarStatusKey, status, { source: "financing-radar" });
      if (status?.config) mergeRuntimeRadarConfig(status);
      hydrating = false;
      return getRenderState();
    }

    function failHydration(error) {
      actionResult = { ok: false, error: `读取雷达状态失败：${error?.message || error || "未知错误"}` };
      resources?.reject?.(radarStatusKey, error, { source: "financing-radar" });
      hydrating = false;
      return getRenderState();
    }

    function beginAction(action = "") {
      actionResult = action ? { pending: true, action } : { pending: true };
      return getRenderState();
    }

    function applyActionStatus(payload, message = "操作完成") {
      const result = payload && typeof payload === "object" ? payload : {};
      status = { ...(status || buildFallbackStatus()), ...result };
      if (status?.config) mergeRuntimeRadarConfig(status);
      const refreshFailed = result.warnings?.some(warning => warning.code === "MANUAL_EVIDENCE_STATUS_REFRESH_FAILED");
      actionResult = { ok: true, message: `${result.message || message}${refreshFailed ? " 状态刷新失败，列表暂保留上次结果，请稍后刷新。" : ""}` };
      return getRenderState();
    }

    function failAction(error) {
      actionResult = { ok: false, error: error?.message || String(error || "操作失败") };
      return getRenderState();
    }

    function setRadarFilter(value = "active") {
      radarFilter = normalizeRadarFilter(value);
      return getRenderState();
    }

    function normalizeRadarFilter(value = "active") {
      const normalized = String(value || "active").trim();
      return ["active", "all", "pending", "blocked", "ingesting", "retrying", "succeeded", "existing", "failed"].includes(normalized) ? normalized : "active";
    }

    function mergeRuntimeRadarConfig(nextStatus = {}) {
      setRuntimeConfig({
        ...currentRuntimeConfig(),
        financingRadar: nextStatus.config || currentRuntimeConfig().financingRadar || {}
      });
    }

    function getHydrationResource() {
      return resources?.get?.(radarStatusKey) || { status: hydrating ? "loading" : "idle", data: status, error: null };
    }

    return {
      getRenderState,
      getHydrationResource,
      shouldHydrate,
      beginHydration,
      applyHydratedStatus,
      failHydration,
      beginAction,
      applyActionStatus,
      failAction,
      setRadarFilter
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof global !== "undefined") global.WikiFinancingRadarViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
