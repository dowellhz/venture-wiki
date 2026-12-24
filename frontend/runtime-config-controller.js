(function initWikiRuntimeConfigController(global) {
  const payloadBuilderFactory = global.WikiRuntimeConfigPayloadBuilder || optionalRequire("./runtime-config-payload-builder.js");
  const chromiumSearchControllerFactory = global.WikiChromiumSearchRuntimeController || optionalRequire("./chromium-search-runtime-controller.js");

  function createRuntimeConfigController({
    $,
    apiClient,
    apiBase,
    stateClient,
    getRuntimeConfig,
    setRuntimeConfig,
    getModelConfig,
    setModelConfig,
    setServerInfo,
    setFeishuTestResult,
    getModelTestResult,
    setModelTestResult,
    setWebSearchTestResult,
    hydrateAuditEvents,
    renderAdmin,
    runtimeConfigFormView = global.WikiRuntimeConfigFormView?.create?.({ query: $, documentRef: document })
  }) {
    const payloadBuilder = payloadBuilderFactory?.create?.({
      runtimeConfigFormView,
      getRuntimeConfig,
      setRuntimeConfig
    });
    const updateRuntimeSearchConfigField = createRuntimeSearchFieldUpdater({
      getRuntimeConfig,
      setRuntimeConfig,
      payloadBuilder
    });
    const chromiumSearchController = chromiumSearchControllerFactory.create({
      apiBase, apiClient, getRuntimeConfig, setRuntimeConfig, setWebSearchTestResult,
      hydrateAuditEvents, renderAdmin, runtimeConfigFormView
    });

    async function testModelConnection(role = "main") {
      if (!apiBase) return;
      const normalizedRole = role === "qa" ? "qa" : "main";
      setModelTestResult({ ...(getModelTestResult() || {}), [normalizedRole]: { pending: true } });
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/model-test", { role: normalizedRole });
        setModelTestResult({ ...(getModelTestResult() || {}), [normalizedRole]: result });
        if (result.config) setModelConfig(result.config);
        await hydrateAuditEvents();
      } catch (error) {
        setModelTestResult({ ...(getModelTestResult() || {}), [normalizedRole]: { ok: false, error: error.message } });
      }
      renderAdmin();
    }

    function selectRuntimeModelProfile(profileId, role = "main") {
      const runtimeConfig = getRuntimeConfig();
      if (!runtimeConfig?.model?.profiles) return;
      const normalizedRole = role === "qa" ? "qa" : "main";
      const selectedId = resolveRuntimeModelProfileId({
        profiles: runtimeConfig.model.profiles,
        selection: profileId,
        role: normalizedRole,
        fallbackId: normalizedRole === "qa" ? runtimeConfig.model.qaActiveId : runtimeConfig.model.activeId
      });
      setRuntimeConfig({
        ...runtimeConfig,
        model: {
          ...runtimeConfig.model,
          ...(normalizedRole === "qa" ? { qaActiveId: selectedId } : { activeId: selectedId }),
          editingId: selectedId
        }
      });
      renderAdmin();
    }

    function updateRuntimeModelName(modelName, role = "main") {
      const runtimeConfig = getRuntimeConfig();
      if (!runtimeConfig?.model?.profiles) return;
      const normalizedRole = role === "qa" ? "qa" : "main";
      const profileId = normalizedRole === "qa"
        ? (runtimeConfig.model.qaActiveId || runtimeConfig.model.activeId || "deepseek")
        : (runtimeConfig.model.activeId || "deepseek");
      setRuntimeConfig({
        ...runtimeConfig,
        model: {
          ...runtimeConfig.model,
          profiles: runtimeConfig.model.profiles.map((profile) => (
            profile.id === profileId ? { ...profile, model: String(modelName || "").trim() || profile.model } : profile
          ))
        }
      });
    }

    async function saveRuntimeConfig(scope = "all") {
      if (!apiBase || !apiClient) return false;
      const normalizedScope = ["model", "feishu", "webSearch", "search", "backgroundTasks"].includes(scope) ? scope : "all";
      const payload = payloadBuilder.buildRuntimeConfigPayload(normalizedScope);
      payloadBuilder.applyOptimisticRuntimeConfig(payload);
      if (normalizedScope === "feishu") {
        setFeishuTestResult({ pending: true, action: "save" });
      } else if (normalizedScope === "webSearch" || normalizedScope === "search") {
        setWebSearchTestResult({ pending: true, action: normalizedScope === "search" ? "saveSearch" : "save" });
      }
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/runtime-config", payload);
        const nextRuntimeConfig = result.config || await stateClient.hydrateRuntimeConfig();
        setRuntimeConfig(nextRuntimeConfig);
        setModelConfig(nextRuntimeConfig?.model || getModelConfig());
        const label = normalizedScope === "feishu" ? "飞书配置" : normalizedScope === "webSearch" ? "WebSearch 配置" : normalizedScope === "search" ? "搜索配置" : normalizedScope === "backgroundTasks" ? "后台任务配置" : normalizedScope === "model" ? "模型配置" : "配置";
        if (normalizedScope === "feishu") {
          setFeishuTestResult({ ok: true, message: `已保存${label}：${result.updatedKeys?.length || 0} 项` });
        } else if (normalizedScope === "webSearch" || normalizedScope === "search") {
          const chromiumRefresh = result.chromiumSearchRefresh;
          const refreshWarning = chromiumRefresh && chromiumRefresh.ok === false ? `；Chromium 热更新失败：${chromiumRefresh.error}` : "";
          setWebSearchTestResult({ ok: true, message: `已保存${label}${refreshWarning}` });
        }
        setServerInfo(await apiClient.requestJson("/api/health/details"));
        await hydrateAuditEvents();
        renderAdmin();
        return true;
      } catch (error) {
        if (normalizedScope === "feishu") setFeishuTestResult({ ok: false, error: `保存失败：${error.message}` });
        else if (normalizedScope === "webSearch" || normalizedScope === "search") setWebSearchTestResult({ ok: false, error: `保存失败：${error.message}` });
        renderAdmin();
        return false;
      }
    }

    function toggleFeishuConnectionEditor(index) {
      runtimeConfigFormView.toggleFeishuConnectionEditor(index);
    }

    function updateFeishuVerificationVisibility(select) {
      runtimeConfigFormView.updateFeishuVerificationVisibility(select);
    }

    async function confirmFeishuConnectionEdit() {
      await saveRuntimeConfig("feishu");
    }

    async function deleteFeishuConnection(index) {
      if (!apiBase || !apiClient) return;
      const connections = runtimeConfigFormView.readFeishuConnectionForms().filter((_, itemIndex) => itemIndex !== Number(index));
      setFeishuTestResult({ pending: true, action: "save" });
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/runtime-config", { actor: "前端配置页", feishu: { connections } });
        setRuntimeConfig(result.config || await stateClient.hydrateRuntimeConfig());
        setServerInfo(await apiClient.requestJson("/api/health/details"));
        setFeishuTestResult({ ok: true, message: "已删除飞书连接" });
        await hydrateAuditEvents();
      } catch (error) {
        setFeishuTestResult({ ok: false, error: `删除失败：${error.message}` });
      }
      renderAdmin();
    }

    function updateRuntimeWebSearchProvider(provider) {
      const runtimeConfig = getRuntimeConfig() || {};
      const normalizedProvider = String(provider || "deepseek").trim().toLowerCase() || "deepseek";
      const current = runtimeConfig.webSearch || {};
      const defaults = normalizedProvider === "bocha"
        ? { baseUrl: "https://api.bochaai.com/v1/web-search", maxUses: 10 }
        : { baseUrl: "https://api.deepseek.com/anthropic/v1/messages", maxUses: 1 };
      setRuntimeConfig({
        ...runtimeConfig,
        webSearch: {
          ...current,
          provider: normalizedProvider,
          baseUrl: defaults.baseUrl,
          maxUses: defaults.maxUses
        }
      });
      renderAdmin();
    }

    async function testFeishuConnection(index = null) {
      if (!apiBase || !apiClient) return;
      const connectionIndex = Number.isFinite(Number(index)) ? Number(index) : null;
      setFeishuTestResult({ pending: true, connectionIndex });
      renderAdmin();
      try {
        setFeishuTestResult(await apiClient.postJson("/api/feishu-test", { connectionIndex, message: "连接测试！" }));
        setServerInfo(await apiClient.requestJson("/api/health/details"));
        await hydrateAuditEvents();
      } catch (error) {
        setFeishuTestResult({ ok: false, error: error.message, connectionIndex });
      }
      renderAdmin();
    }

    async function testWebSearchConnection() {
      if (!apiBase || !apiClient) return;
      setWebSearchTestResult({ pending: true });
      renderAdmin();
      try {
        setWebSearchTestResult(await apiClient.post("/api/web-search-test"));
        await hydrateAuditEvents();
      } catch (error) {
        setWebSearchTestResult({ ok: false, error: error.message });
      }
      renderAdmin();
    }

    async function testOpenDeepResearchConnection() {
      if (!apiBase || !apiClient) return;
      setWebSearchTestResult({ pending: true, kind: "openDeepResearch" });
      renderAdmin();
      try {
        const result = await apiClient.post("/api/open-deep-research-test");
        setWebSearchTestResult({ ...result, kind: "openDeepResearch" });
        setServerInfo(await apiClient.requestJson("/api/health/details"));
        await hydrateAuditEvents();
      } catch (error) {
        setWebSearchTestResult({ ok: false, kind: "openDeepResearch", error: error.message });
      }
      renderAdmin();
    }

    async function toggleFeishuLongConnection(action) {
      if (!apiBase || !apiClient || !action) return;
      setFeishuTestResult({ pending: true, action });
      renderAdmin();
      try {
        setFeishuTestResult(await apiClient.postJson("/api/feishu-long-connection/action", { action, actor: "前端配置页" }));
        setServerInfo(await apiClient.requestJson("/api/health/details"));
        await hydrateAuditEvents();
      } catch (error) {
        setFeishuTestResult({ ok: false, error: error.message });
      }
      renderAdmin();
    }

    return {
      testModelConnection,
      selectRuntimeModelProfile,
      updateRuntimeModelName,
      updateRuntimeWebSearchProvider,
      updateRuntimeSearchConfigField,
      saveRuntimeConfig,
      toggleFeishuConnectionEditor,
      updateFeishuVerificationVisibility,
      confirmFeishuConnectionEdit,
      deleteFeishuConnection,
      testFeishuConnection,
      testWebSearchConnection,
      testChromiumSearchConnection: chromiumSearchController.testConnection,
      refreshChromiumSearchStatus: chromiumSearchController.refreshStatus,
      probeChromiumSearchEngine: chromiumSearchController.probeEngine,
      testOpenDeepResearchConnection,
      toggleFeishuLongConnection
    };
  }

  function createRuntimeSearchFieldUpdater({ getRuntimeConfig, setRuntimeConfig, payloadBuilder }) {
    return (field, value, siteId = "") => {
      const runtimeConfig = getRuntimeConfig() || {};
      const normalized = String(value || "").trim();
      const next = {
        ...runtimeConfig,
        crawler: { ...(runtimeConfig.crawler || {}) },
        webSearch: { ...(runtimeConfig.webSearch || {}) }
      };
      if (field === "crawler.enabled") next.crawler.enabled = normalized;
      else if (field === "crawler.startupSiteEnabled") next.crawler.startupSiteEnabled = normalized;
      else if (field === "webSearch.enabled") next.webSearch.enabled = normalized;
      else if (field === "crawler.startupSite" && siteId) {
        const toggles = { ...(next.crawler.startupSiteToggles || {}) };
        toggles[siteId] = normalized;
        next.crawler.startupSiteToggles = toggles;
        next.crawler.startupSites = payloadBuilder.mergeStartupSiteToggles(next.crawler.startupSites, toggles);
      }
      setRuntimeConfig(next);
    };
  }

  function resolveRuntimeModelProfileId({ profiles = [], selection = "", role = "main", fallbackId = "" } = {}) {
    const normalizedSelection = String(selection || "").trim();
    const normalizedRole = role === "qa" ? "qa" : "main";
    const roleProfile = profiles.find((profile) => (
      profile.id === `${normalizedSelection}-${normalizedRole}`
    ));
    if (roleProfile) return roleProfile.id;
    const exact = profiles.find((profile) => profile.id === normalizedSelection);
    if (exact) return exact.id;
    const providerProfile = profiles.find((profile) => (
      String(profile.provider || profile.id || "").trim() === normalizedSelection
    ));
    return providerProfile?.id || String(fallbackId || "deepseek").trim() || "deepseek";
  }

  function optionalRequire(path) {
    try {
      if (typeof require === "function") return require(path);
    } catch {}
    return null;
  }

  global.WikiRuntimeConfigController = { createRuntimeConfigController, resolveRuntimeModelProfileId };
})(typeof window !== "undefined" ? window : globalThis);
