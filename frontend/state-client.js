(function initWikiStateClient(global) {
  function createWikiStateClient({
    storageKey,
    schemaVersion,
    apiBase,
    apiClient,
    createDefaultState,
    getInitialEntryId = () => "",
    getInitialRoute = () => ({}),
    getSession = () => null,
    logger = { warn: () => {} }
  }) {
    function loadState() {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.schemaVersion === schemaVersion) return parsed;
        localStorage.removeItem(storageKey);
      }
      return createDefaultState();
    }

    function saveState(state) {
      state.schemaVersion = schemaVersion;
      if (!apiBase) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(state));
        } catch (error) {
          logger.warn("本地缓存空间不足，已跳过保存完整 Wiki 状态。", error);
        }
      }
    }

    async function hydrateServerCoreBundle() {
      if (!apiBase || !apiClient) return null;
      const [serverInfo, statePayload] = await Promise.all([
        apiClient.requestJson("/api/health/details"),
        apiClient.requestJson("/api/state/core")
      ]);
      return {
        serverInfo,
        state: statePayload.state || null
      };
    }

    let openingDetail = null;
    async function hydrateAuthBootstrap() {
      if (!apiBase || !apiClient) return null;
      openingDetail = null;
      const id = String(getInitialEntryId() || "").trim();
      const scope = bootstrapScope(getInitialRoute(), id);
      const bootstrap = apiClient.requestJson(`/api/auth/bootstrap?scope=${scope}`);
      if (!id) return bootstrap;
      // Both endpoints enforce access. Only consume the early read for this login and route.
      const detail = Promise.allSettled([readEntryDetail(id)]);
      const result = await bootstrap;
      if (result?.authenticated && result.user && id === getInitialEntryId()) {
        openingDetail = { id, user: result.user, detail, expires: Date.now() + 15000 };
      }
      return result;
    }

    async function hydrateWorkspace(signal) {
      const payload = await apiClient.requestJson("/api/state/core?scope=workspace", { signal, priority: "low" });
      if (!Array.isArray(payload?.state?.drafts)) throw new Error("工作区数据不完整");
      return payload.state;
    }

    async function hydrateServerAuxiliaryBundle() {
      if (!apiBase || !apiClient) return null;
      const [modelConfig, runtimeConfig, auditPayload, tokenUsagePayload] = await Promise.all([
        apiClient.requestJson("/api/model-config"),
        apiClient.requestJson("/api/runtime-config"),
        apiClient.requestJson("/api/audit?limit=20"),
        apiClient.requestJson("/api/token-usage?days=7").catch(() => null)
      ]);
      return {
        modelConfig,
        runtimeConfig,
        auditEvents: auditPayload.events || [],
        tokenUsage: tokenUsagePayload || null
      };
    }

    async function hydrateTokenUsage() {
      if (!apiBase || !apiClient) return null;
      return apiClient.requestJson("/api/token-usage?days=7").catch(() => null);
    }

    async function hydrateAuditEvents(limit = 20) {
      if (!apiBase || !apiClient) return [];
      const payload = await apiClient.requestJson(`/api/audit?limit=${encodeURIComponent(limit)}`);
      return payload.events || [];
    }

    async function hydrateModelConfig() {
      if (!apiBase || !apiClient) return null;
      return apiClient.requestJson("/api/model-config");
    }

    async function hydrateRuntimeConfig() {
      if (!apiBase || !apiClient) return null;
      return apiClient.requestJson("/api/runtime-config");
    }

    async function hydrateWikiLintStatus(options = {}) {
      if (!apiBase || !apiClient) return null;
      const findingsLimit = Math.max(1, Math.min(500, Number(options.findingsLimit || options.limit || 50)));
      const executionsLimit = Math.max(1, Math.min(200, Number(options.executionsLimit || 20)));
      const runsLimit = Math.max(1, Math.min(100, Number(options.runsLimit || 20)));
      const params = new URLSearchParams({
        findingsLimit: String(findingsLimit),
        executionsLimit: String(executionsLimit),
        runsLimit: String(runsLimit)
      });
      return apiClient.requestJson(`/api/wiki-lint/status?${params.toString()}`);
    }

    async function hydrateEntryDetail(entryId) {
      const id = String(entryId || "").trim();
      if (!apiBase || !apiClient || !id) return null;
      const early = openingDetail;
      openingDetail = null;
      if (early?.id === id && early.user === getSession() && Date.now() < early.expires) {
        const [response] = await early.detail;
        if (response.status === "rejected") throw response.reason;
        return response.value;
      }
      return readEntryDetail(id);
    }

    async function readEntryDetail(id) {
      return apiClient.requestJson(`/api/entries/detail?entryId=${encodeURIComponent(id)}&view=page`);
    }

    async function hydrateDraftDetail(draftId) {
      const id = String(draftId || "").trim();
      if (!apiBase || !apiClient || !id) return null;
      return apiClient.requestJson(`/api/drafts/detail?draftId=${encodeURIComponent(id)}`);
    }

    function resetLocalState() {
      localStorage.removeItem(storageKey);
      return createDefaultState();
    }

    return {
      loadState,
      saveState,
      hydrateServerCoreBundle,
      hydrateAuthBootstrap,
      hydrateWorkspace,
      hydrateServerAuxiliaryBundle,
      hydrateTokenUsage,
      hydrateAuditEvents,
      hydrateModelConfig,
      hydrateRuntimeConfig,
      hydrateWikiLintStatus,
      hydrateEntryDetail,
      hydrateDraftDetail,
      resetLocalState
    };
  }

  function bootstrapScope(route, id) {
    if (route.currentView === "us" || (route.currentView === "wiki" && id)) return "reader";
    if (route.currentView !== "wiki" || route.wikiDirectoryType !== "公司" || route.directoryLayout !== "list") {
      return "initial";
    }
    return Number(route.directoryPage) === 1 && !route.directoryLevel1 && !route.directoryLevel2
      && !route.companyDirectoryStageFilters?.size && !route.companyDirectoryCategoryFilters?.size
      ? "directory" : "initial";
  }

  const api = { create: createWikiStateClient };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiStateClient = api;
})(typeof window !== "undefined" ? window : globalThis);
