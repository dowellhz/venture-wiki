(function initWikiAppControllerRegistry(global) {
  function createAdminControllers(deps = {}) {
    const {
      query,
      documentRef = global.document,
      apiBase = "",
      apiClient,
      stateClient,
      getState = () => ({}),
      setState = () => {},
      cssEscape = (value) => value,
      hydrateAuditEvents = () => {},
      renderAdmin = () => {},
      render = () => {},
      normalizeCompanyTaxonomy = (value) => value,
      defaultCompanyTaxonomy = {},
      readCompanyTaxonomyText = () => "",
      saveState = () => {},
      hydrateWikiLintStatus = () => {},
      factories = {}
    } = deps;
    const adminViewModelFactory = factories.adminViewModel || global.WikiAdminViewModel;
    const runtimeConfigControllerFactory = factories.runtimeConfigController || global.WikiRuntimeConfigController;
    const runtimeConfigFormViewFactory = factories.runtimeConfigFormView || global.WikiRuntimeConfigFormView;
    const adminActionControllerFactory = factories.adminActionController || global.WikiAdminActionController;

    const adminViewModel = adminViewModelFactory.create({ getState, setState });
    const runtimeConfigController = runtimeConfigControllerFactory.createRuntimeConfigController({
      $: query,
      apiClient,
      apiBase,
      stateClient,
      getRuntimeConfig: adminViewModel.getRuntimeConfig,
      setRuntimeConfig: adminViewModel.setRuntimeConfig,
      getModelConfig: adminViewModel.getModelConfig,
      setModelConfig: adminViewModel.setModelConfig,
      getServerInfo: adminViewModel.getServerInfo,
      setServerInfo: adminViewModel.setServerInfo,
      getFeishuTestResult: adminViewModel.getFeishuTestResult,
      setFeishuTestResult: adminViewModel.setFeishuTestResult,
      getModelTestResult: adminViewModel.getModelTestResult,
      setModelTestResult: adminViewModel.setModelTestResult,
      getWebSearchTestResult: adminViewModel.getWebSearchTestResult,
      setWebSearchTestResult: adminViewModel.setWebSearchTestResult,
      runtimeConfigFormView: runtimeConfigFormViewFactory.create({ query, documentRef, cssEscape }),
      hydrateAuditEvents,
      renderAdmin
    });
    const adminActionController = adminActionControllerFactory.create({
      apiBase,
      apiClient,
      getState,
      setState,
      adminViewModel,
      runtimeConfigController,
      normalizeCompanyTaxonomy,
      defaultCompanyTaxonomy,
      readCompanyTaxonomyText,
      saveState,
      render,
      renderAdmin,
      hydrateAuditEvents,
      hydrateWikiLintStatus
    });
    return { adminViewModel, runtimeConfigController, adminActionController };
  }

  function createFinancingRadarControllers(deps = {}) {
    const {
      query,
      apiBase = "",
      apiClient,
      stateClient,
      getState = () => ({}),
      getRuntimeConfig = () => ({}),
      setRuntimeConfig = () => {},
      hydrateAuditEvents = () => {},
      renderFinancingRadar = () => {},
      readInputValue = () => "",
      getCurrentView = () => "",
      factories = {}
    } = deps;
    const viewModelFactory = factories.financingRadarViewModel || global.WikiFinancingRadarViewModel;
    const actionControllerFactory = factories.financingRadarActionController || global.WikiFinancingRadarActionController;
    const financingRadarViewModel = viewModelFactory.create({
      getState,
      getRuntimeConfig,
      setRuntimeConfig
    });
    const financingRadarActionController = actionControllerFactory.create({
      $: query,
      apiBase,
      apiClient,
      financingRadarViewModel,
      stateClient,
      getRuntimeConfig,
      setRuntimeConfig,
      hydrateAuditEvents,
      renderFinancingRadar,
      readInputValue,
      getCurrentView
    });
    return { financingRadarViewModel, financingRadarActionController };
  }

  function createStatusControllers(deps = {}) {
    const {
      query,
      apiBase = "",
      apiClient,
      nowIso = () => new Date().toISOString(),
      getAuditEvents = () => [],
      getCurrentView = () => "",
      escapeHtml = (value) => value,
      formatDisplayTimestamp = (value) => value,
      factories = {}
    } = deps;
    const viewModelFactory = factories.statusViewModel || global.WikiStatusViewModel;
    const controllerFactory = factories.statusController || global.WikiStatusController;
    const statusViewModel = viewModelFactory.create({ nowIso });
    const statusController = controllerFactory.create({
      $: query,
      apiBase,
      apiClient,
      statusViewModel,
      statusView: factories.statusView || global.WikiStatusView,
      adminView: factories.adminView || global.WikiAdminView,
      getAuditEvents,
      getCurrentView,
      escapeHtml,
      formatDisplayTimestamp
    });
    return { statusViewModel, statusController };
  }

  const api = { createAdminControllers, createFinancingRadarControllers, createStatusControllers };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
