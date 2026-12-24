(function initWikiEntryDetailResearchGraphController(global) {
  const resourceApi = typeof require === "function"
    ? require("./async-resource-state.js")
    : global.WikiAsyncResourceState;
  const { createResourceStore, toLoadedStatus } = resourceApi || {};

  function create(deps = {}) {
    const { Result, apiBase = "", apiClient = null, getCurrentView = () => "", getSelectedEntryId = () => "", renderEntryDetail = () => {}, logger = global.console, researchReportView = null } = deps;
    const researchGraphResources = createResourceStore?.() || createFallbackResourceStore();
  function renderResearchGraphSection(entry) {
    const status = ensureResearchGraphHydrated(entry);
    const graph = researchGraphResources.get(entry.id).data;
    return researchReportView?.renderResearchGraphSection?.(entry, { status, graph }) || "";
  }

  function ensureResearchGraphHydrated(entry) {
    const id = String(entry?.id || "").trim();
    if (!id || !apiBase || !apiClient?.requestJson) return "idle";
    const current = toLoadedStatus?.(researchGraphResources.get(id)) || fallbackLoadedStatus(researchGraphResources.get(id));
    if (current === "loading" || current === "loaded" || current === "error") return current;
    hydrateResearchGraph(id);
    return "loading";
  }

  async function hydrateResearchGraph(entryId) {
    const id = String(entryId || "").trim();
    if (!id || researchGraphResources.get(id).status === "loading") return;
    const request = researchGraphResources.begin(id, { source: "research-graph" });
    try {
      const payload = await apiClient.requestJson(`/api/research-graph/report?entryId=${encodeURIComponent(id)}&depth=1`);
      if (!payload?.ok) throw new Error(payload?.error || "Research graph load failed");
      if (!researchGraphResources.isCurrent(id, request.requestId)) return;
      researchGraphResources.resolve(id, payload, { requestId: request.requestId, source: "research-graph" });
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
    } catch (error) {
      if (!researchGraphResources.isCurrent(id, request.requestId)) return;
      logger?.warn?.("研究关系加载失败", error);
      researchGraphResources.reject(id, error, { requestId: request.requestId, source: "research-graph" });
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
    }
  }

  async function rebuildResearchGraph(entryId) {
    const id = String(entryId || "").trim();
    if (!id || !apiClient?.postJson) return Result.fail("研究图谱接口未启用");
    researchGraphResources.begin(id, { source: "research-graph" });
    try {
      const result = await apiClient.postJson("/api/research-graph/rebuild", { entryId: id, actor: "当前用户" });
      if (!result?.ok) throw new Error(result?.error || "Research graph rebuild failed");
      researchGraphResources.reset(id);
      await hydrateResearchGraph(id);
      return result;
    } catch (error) {
      logger?.warn?.("研究图谱重建失败", error);
      researchGraphResources.reject(id, error, { source: "research-graph" });
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
      return Result.fail(error.message || String(error));
    }
  }

    return { hydrateResearchGraph, rebuildResearchGraph, renderResearchGraphSection, getResearchGraphResource: (entryId) => researchGraphResources.get(entryId) };
  }

  function createFallbackResourceStore() {
    const values = new Map();
    return {
      get: (key) => values.get(String(key || "").trim()) || { status: "idle", data: null, error: null, requestId: "" },
      begin: (key) => {
        const id = String(key || "").trim();
        const state = { status: "loading", data: null, error: null, requestId: `${id}:fallback` };
        values.set(id, state);
        return state;
      },
      resolve: (key, data) => {
        const state = { status: "ready", data, error: null, requestId: "" };
        values.set(String(key || "").trim(), state);
        return state;
      },
      reject: (key, error) => {
        const current = values.get(String(key || "").trim()) || {};
        const state = { ...current, status: "error", error };
        values.set(String(key || "").trim(), state);
        return state;
      },
      reset: (key) => values.delete(String(key || "").trim()),
      isCurrent: () => true
    };
  }

  function fallbackLoadedStatus(state = {}) {
    if (state.status === "ready" || state.status === "stale") return "loaded";
    if (state.status === "loading") return "loading";
    if (state.status === "error") return "error";
    return "";
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailResearchGraphController = api;
})(typeof window !== "undefined" ? window : globalThis);
