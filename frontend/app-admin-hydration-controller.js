(function initWikiAppAdminHydrationController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      stateClient,
      adminViewModel,
      getCurrentView = () => "",
      renderAdmin = () => {},
      logger = { warn: () => {} }
    } = deps;

    async function hydrateModelConfig() {
      const runtimeConfig = await stateClient.hydrateRuntimeConfig();
      adminViewModel.setRuntimeConfig(runtimeConfig);
      adminViewModel.setModelConfig(runtimeConfig?.model || await stateClient.hydrateModelConfig());
    }

    async function hydrateWikiLintStatus() {
      const currentView = getCurrentView();
      if (!apiBase || !apiClient || !adminViewModel.shouldHydrateWikiLintStatus({ apiBase, currentView })) return;
      adminViewModel.beginWikiLintStatusHydration();
      try {
        const payload = await stateClient.hydrateWikiLintStatus();
        adminViewModel.applyWikiLintStatus(payload);
        if (getCurrentView() === "admin") renderAdmin();
      } catch (error) {
        adminViewModel.failWikiLintStatusHydration();
        logger.warn("Wiki 清洗状态加载失败", error);
        adminViewModel.setModelTestResult?.({ ok: false, error: `清洗与审计状态加载失败：${error.message}；请刷新状态重试。` });
        if (getCurrentView() === "admin") renderAdmin();
      }
    }

    return {
      hydrateModelConfig,
      hydrateWikiLintStatus
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppAdminHydrationController = api;
})(typeof window !== "undefined" ? window : globalThis);
