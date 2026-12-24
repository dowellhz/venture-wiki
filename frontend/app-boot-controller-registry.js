(function initWikiAppBootControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      documentRef,
      windowRef = global,
      apiBase = "",
      appVersion = "",
      logger,
      appViewModel,
      stateClient,
      wikiDirectoryViewModel,
      controllers = {},
      helpers = {}
    } = deps;

    const appEventActions = factoryRoot.WikiAppEventActionsFactory.create({
      controllers,
      helpers
    });
    const appEventBindingController = factoryRoot.WikiAppEventBindingController.create({
      query,
      documentRef,
      logger,
      appViewModel,
      stateClient,
      wikiDirectoryViewModel,
      readCurrentView: helpers.readCurrentView,
      readWikiDirectoryType: helpers.readWikiDirectoryType,
      readDirectoryLevel1: helpers.readDirectoryLevel1,
      readDirectoryLevel2: helpers.readDirectoryLevel2,
      readDirectoryLayout: helpers.readDirectoryLayout,
      readCompanyDirectoryLevel1: helpers.readCompanyDirectoryLevel1,
      readCompanyDirectoryLevel2: helpers.readCompanyDirectoryLevel2,
      readCompanyDirectoryLayout: helpers.readCompanyDirectoryLayout,
      readResearchGraphFilter: helpers.readResearchGraphFilter,
      selectCompanyDirectoryRoute: helpers.selectCompanyDirectoryRoute,
      switchView: helpers.switchView,
      renderWikiRoute: helpers.renderWikiRoute,
      renderWikiEntryRoute: helpers.renderWikiEntryRoute,
      renderWikiDirectoryRoute: helpers.renderWikiDirectoryRoute,
      renderWikiDirectoryPageRoute: helpers.renderWikiDirectoryPageRoute,
      renderCompanyDirectoryPageRoute: helpers.renderCompanyDirectoryPageRoute,
      syncUrlState: helpers.syncUrlState,
      render: helpers.render,
      deferRender: helpers.deferRender,
      clearGlobalSearch: controllers.globalSearchController.clearGlobalSearch,
      hydrateFinancingRadarStatus: controllers.financingRadarActionController.hydrateFinancingRadarStatus,
      hydrateUsCompanyRadarStatus: controllers.usCompanyModule.hydrateRadarStatus,
      ...appEventActions
    });
    appEventBindingController.bind();

    const appStartupController = factoryRoot.WikiAppStartupController.create({
      windowRef,
      documentRef,
      apiBase,
      appVersion,
      handlePopState: () => controllers.appRouteController.handlePopState(),
      hydrateUploaderInput: controllers.ingestSupportController.hydrateUploaderInput,
      syncIngestForms: helpers.syncIngestForms,
      applyRouteFromUrl: helpers.applyRouteFromUrl,
      switchView: helpers.switchView,
      getCurrentView: helpers.readCurrentView,
      renderAuthScreen: controllers.authController.renderAuthScreen,
      hydrateAuthState: controllers.authController.hydrateAuthState,
      render: helpers.render,
      hydrateServerState: helpers.hydrateServerState,
      hydrateLastBatchIngestStatus: controllers.batchIngestController.hydrateLastStatus,
      query
    });
    appStartupController.start();

    return {
      appEventActions,
      appEventBindingController,
      appStartupController
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppBootControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
