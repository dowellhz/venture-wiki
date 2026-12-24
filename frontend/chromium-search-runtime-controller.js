(function initWikiChromiumSearchRuntimeController(global) {
  function create({ apiBase, apiClient, getRuntimeConfig, setRuntimeConfig, setWebSearchTestResult, hydrateAuditEvents, renderAdmin, runtimeConfigFormView } = {}) {
    async function testConnection() {
      if (!apiBase || !apiClient) return;
      setWebSearchTestResult({ pending: true, kind: "chromiumSearch" });
      renderAdmin();
      try {
        const query = readQuery();
        const result = await apiClient.postJson("/api/chromium-search-test", { query });
        setWebSearchTestResult({ ...result, kind: "chromiumSearch" });
        await refreshStatus();
        await hydrateAuditEvents();
      } catch (error) {
        setWebSearchTestResult({ ok: false, kind: "chromiumSearch", error: error.message });
      }
      renderAdmin();
    }

    async function refreshStatus() {
      if (!apiBase || !apiClient) return;
      try {
        const result = await apiClient.requestJson("/api/chromium-search-status");
        applyStatus(result.payload || null);
      } catch (error) {
        setWebSearchTestResult({ ok: false, kind: "chromiumSearch", error: error.message });
      }
      renderAdmin();
    }

    async function probeEngine(engine) {
      if (!apiBase || !apiClient || !engine) return;
      setWebSearchTestResult({ pending: true, kind: "chromiumSearch" });
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/chromium-search-engine-probe", { engine, query: readQuery(), actor: "前端配置页" });
        setWebSearchTestResult({ ...result, kind: "chromiumSearch", message: result.ok ? `${engine} 受控探测成功` : "" });
        await refreshStatus();
        await hydrateAuditEvents();
      } catch (error) {
        setWebSearchTestResult({ ok: false, kind: "chromiumSearch", error: error.message });
        renderAdmin();
      }
    }

    function applyStatus(status) {
      const runtimeConfig = getRuntimeConfig() || {};
      setRuntimeConfig({ ...runtimeConfig, chromiumSearch: { ...(runtimeConfig.chromiumSearch || {}), runtimeStatus: status } });
    }

    function readQuery() {
      return runtimeConfigFormView.readInputValue("#runtimeChromiumSearchTestQueryInput") || "OpenAI funding";
    }

    return { probeEngine, refreshStatus, testConnection };
  }

  const api = { create };
  global.WikiChromiumSearchRuntimeController = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
