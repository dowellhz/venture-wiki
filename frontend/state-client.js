(function initWikiStateClient(global) {
  function createWikiStateClient({
    storageKey,
    schemaVersion,
    apiBase,
    apiClient,
    createDefaultState,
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

    async function hydrateAuthBootstrap() {
      if (!apiBase || !apiClient) return null;
      return apiClient.requestJson("/api/auth/bootstrap?scope=initial");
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
      return apiClient.requestJson(`/api/entries/detail?entryId=${encodeURIComponent(id)}`);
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

  global.WikiStateClient = { create: createWikiStateClient };
})(window);
