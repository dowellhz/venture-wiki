(function initWikiAppFeatureControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      documentRef,
      apiBase = "",
      apiClient,
      stateClient,
      appViewModel,
      wikiConfig = {},
      getState,
      setState,
      getCurrentView,
      escapeHtml,
      formatRichText,
      formatDisplayTimestamp,
      cssEscape,
      hydrateAuditEvents,
      hydrateWikiLintStatus,
      renderAdmin,
      render,
      renderEntryDetail,
      renderFinancingRadar,
      renderUsCompanyDirectory,
      renderUsCompanyRadar,
      syncUrlState,
      switchView,
      normalizeCompanyTaxonomy,
      readInputValue,
      apiPath,
      mergeUsCompanyDetailPayload,
      saveState,
      formatTokenCount,
      isCurrentUserAdmin = () => false,
      defaultCompanyTaxonomy = []
    } = deps;
    const templates = wikiConfig.templates || {};
    const connectors = wikiConfig.connectors || [];
    const appDirectoryRenderer = factoryRoot.WikiAppDirectoryRenderer.create({ escapeHtml });
    const appEntrySourceFormatters = factoryRoot.WikiAppEntrySourceFormatters.create({ formatDisplayTimestamp });
    const companyIntroSync = factoryRoot.WikiAppCompanyIntroSync;
    const globalSearchController = factoryRoot.WikiGlobalSearchController.create({
      $: query,
      apiClient,
      escapeHtml,
      getCurrentView,
      switchView,
      selectSearchRoute: appViewModel.selectWikiSearchRoute,
      syncUrlState,
      renderApp: render,
      renderEntryDetail,
      globalSearchView: factoryRoot.WikiGlobalSearchView
    });
    const { adminViewModel, runtimeConfigController, adminActionController } = factoryRoot.WikiAppControllerRegistry.createAdminControllers({
      query,
      documentRef,
      apiBase,
      apiClient,
      stateClient,
      getState,
      setState,
      cssEscape,
      hydrateAuditEvents,
      renderAdmin,
      render,
      normalizeCompanyTaxonomy,
      defaultCompanyTaxonomy,
      readCompanyTaxonomyText: () => query("#companyTaxonomyInput")?.value || "",
      saveState,
      hydrateWikiLintStatus,
      getCurrentView,
      logger: deps.logger
    });
    const appDashboardView = factoryRoot.WikiAppDashboardView.create({
      $: query,
      apiBase,
      appViewModel,
      adminViewModel,
      isCurrentUserAdmin,
      navIcon: appDirectoryRenderer.navIcon,
      escapeHtml,
      formatTokenCount
    });
    const appStateSyncController = factoryRoot.WikiAppStateSyncController.create({
      stateClient,
      appViewModel,
      getState,
      renderBackendStatus: appDashboardView.renderBackendStatus
    });
    const { financingRadarViewModel, financingRadarActionController } = factoryRoot.WikiAppControllerRegistry.createFinancingRadarControllers({
      query,
      apiBase,
      apiClient,
      stateClient,
      getState,
      getRuntimeConfig: adminViewModel.getRuntimeConfig,
      setRuntimeConfig: adminViewModel.setRuntimeConfig,
      hydrateAuditEvents,
      renderFinancingRadar,
      readInputValue,
      getCurrentView
    });
    const usCompanyDeps = {
      $: query,
      apiBase,
      apiClient,
      getState,
      setState,
      hydrateAuditEvents,
      renderUsCompanyDirectory,
      renderUsCompanyRadar,
      readInputValue,
      apiPath,
      getCurrentView,
      isCurrentUserAdmin,
      syncUrlState: () => syncUrlState(),
      mergeUsCompanyDetailPayload
    };
    const usCompanyModule = factoryRoot.WikiFeatureRegistry?.resolve
      ? factoryRoot.WikiFeatureRegistry.resolve("us-company", usCompanyDeps)
      : factoryRoot.WikiUsCompanyModule.create(usCompanyDeps);
    const { statusViewModel, statusController } = factoryRoot.WikiAppControllerRegistry.createStatusControllers({
      query,
      apiBase,
      apiClient,
      nowIso: deps.nowIso,
      getAuditEvents: () => appViewModel.getAuditEvents(),
      getCurrentView,
      escapeHtml,
      formatDisplayTimestamp
    });
    const qaViewModel = factoryRoot.WikiQaViewModel.create();
    const authViewModel = factoryRoot.WikiAuthViewModel.create();
    const auxiliaryPageRenderer = factoryRoot.WikiAppAuxiliaryPageRenderer.create({
      query,
      getState,
      qaViewModel,
      formatRichText,
      escapeHtml,
      formatDisplayTimestamp
    });
    const userManagementDraftController = factoryRoot.WikiAppUserManagementDraft.create({
      query,
      getCurrentView,
      authViewModel
    });

    return {
      templates,
      connectors,
      appDirectoryRenderer,
      navIcon: appDirectoryRenderer.navIcon,
      categoryIcon: appDirectoryRenderer.categoryIcon,
      utilityIcon: appDirectoryRenderer.utilityIcon,
      renderBreadcrumb: appDirectoryRenderer.renderBreadcrumb,
      appEntrySourceFormatters,
      entrySourceTypeLabel: appEntrySourceFormatters.entrySourceTypeLabel,
      formatSourceTimestamp: appEntrySourceFormatters.formatSourceTimestamp,
      shortenCitationUrl: appEntrySourceFormatters.shortenCitationUrl,
      browserFileDownloadUrl: appEntrySourceFormatters.browserFileDownloadUrl,
      syncCompanyIntroSection: companyIntroSync.syncCompanyIntroSection,
      summarizeCompanyIntroSection: companyIntroSync.summarizeCompanyIntroSection,
      globalSearchController,
      adminViewModel,
      runtimeConfigController,
      adminActionController,
      appDashboardView,
      appStateSyncController,
      financingRadarViewModel,
      financingRadarActionController,
      usCompanyModule,
      statusViewModel,
      statusController,
      qaViewModel,
      authViewModel,
      auxiliaryPageRenderer,
      userManagementDraftController
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppFeatureControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
