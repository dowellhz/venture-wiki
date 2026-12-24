(function initWikiAppSupportControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      queryAll,
      documentRef,
      localStorageRef,
      apiBase = "",
      apiClient,
      stateClient,
      uploaderCacheKey = "",
      lastUploaderKey = "",
      authSessionHintKey = "",
      authCheckingMessage = "",
      authRequiredMessage = "",
      getState,
      setState,
      getUiState,
      setUiState,
      getCurrentView,
      getSelectedEntryId,
      getWikiDirectoryType,
      appViewModel,
      adminViewModel,
      authViewModel,
      reviewViewModel,
      ingestViewModel,
      entryDetailViewModel,
      userManagementDraftController,
      batchIngestController,
      hydrateUsCompanyRadarStatus = null,
      jobSummaryRenderWikiRoute,
      render,
      renderAdmin,
      renderDrafts,
      renderEntryDetailFromLiveUpdate,
      renderWikiRoute,
      switchView,
      hydrateAuthUsers,
      hydrateServerState,
      isCurrentUserAdmin,
      hydrateWikiLintStatus,
      getCompanyTaxonomy,
      escapeHtml,
      cssEscape,
      parseTimestampMs,
      nowIso,
      connectors = [],
      logger
    } = deps;

    const jobSummaryController = factoryRoot.WikiAppJobSummaryController.create({
      apiBase,
      apiClient,
      getUiState,
      setUiState,
      nowIso,
      getCurrentView,
      getWikiDirectoryType,
      getSelectedEntryId,
      getAuthenticated: () => authViewModel.getAuthState().authenticated,
      isDocumentHidden: () => documentRef.hidden,
      hydrateUsCompanyRadarStatus,
      renderWikiRoute: jobSummaryRenderWikiRoute || renderWikiRoute
    });
    const authController = factoryRoot.WikiAuthController.create({
      $: query,
      apiClient,
      apiBase,
      authSessionHintKey,
      authCheckingMessage,
      authRequiredMessage,
      escapeHtml,
      cssEscape,
      getAuthState: authViewModel.getAuthState,
      setAuthState: authViewModel.setAuthState,
      getAuthUsersHydrating: authViewModel.getAuthUsersHydrating,
      setAuthUsersHydrating: authViewModel.setAuthUsersHydrating,
      getAuthUserActionPending: authViewModel.getAuthUserActionPending,
      setAuthUserActionPending: authViewModel.setAuthUserActionPending,
      getAuthLogoutPending: authViewModel.getAuthLogoutPending,
      setAuthLogoutPending: authViewModel.setAuthLogoutPending,
      getUserManagementDraft: authViewModel.getUserManagementDraft,
      setUserManagementDraft: authViewModel.setUserManagementDraft,
      setBackendHydrated: appViewModel.setBackendHydrated,
      hydrateAuthUsers,
      hydrateAuthBootstrap: () => stateClient.hydrateAuthBootstrap(),
      applyServerCorePayload: (payload) => deps.getAppShellController().applyServerCorePayload(payload),
      hydrateServerState,
      hydrateLastBatchIngestStatus: batchIngestController.hydrateLastStatus,
      startAuthenticatedServices: jobSummaryController.startAuthenticatedServices,
      render,
      renderAdmin,
      authView: factoryRoot.WikiAuthView.create({
        query,
        documentRef,
        escapeHtml,
        authCheckingMessage,
        authRequiredMessage
      })
    });
    const appShellSupportController = factoryRoot.WikiAppShellSupportController.create({
      query,
      queryAll,
      apiBase,
      getState,
      getCurrentView,
      authViewModel,
      ingestViewModel,
      appViewModel,
      parseTimestampMs,
      isCurrentUserAdmin,
      hydrateAuthUsers,
      renderAdmin,
      switchView
    });
    const renderSchedulerController = factoryRoot.WikiRenderSchedulerController.create({
      getDeferredAppRender: appViewModel.getDeferredAppRender,
      setDeferredAppRender: appViewModel.setDeferredAppRender,
      render
    });
    const backgroundJobController = factoryRoot.WikiBackgroundJobController.create({
      apiBase,
      apiClient,
      getPending: ingestViewModel.getPending,
      patchPending: ingestViewModel.patchPending,
      setBackendProgress: ingestViewModel.setBackendProgress,
      clearPending: ingestViewModel.clearPending,
      buildRecoverProgressEvent: ingestViewModel.buildRecoverProgressEvent,
      buildExpiredProgressEvent: ingestViewModel.buildExpiredProgressEvent,
      buildPollingRetryPatch: ingestViewModel.buildPollingRetryPatch,
      applyLiveJobProgressEvents: entryDetailViewModel.applyLiveJobProgressEvents,
      clearLiveEntryUpdates: entryDetailViewModel.clearLiveEntryUpdates,
      setPendingStage: ingestViewModel.setPendingStage,
      failPending: deps.failIngestPending,
      cancelPending: deps.cancelIngestPending,
      render,
      renderDrafts,
      renderEntryDetailFromLiveUpdate,
      getCurrentView,
      getSelectedEntryId,
      setState,
      refreshState: async () => (await stateClient.hydrateServerCoreBundle())?.state || null,
      setBackendAvailable: appViewModel.setBackendAvailable,
      selectDraftAfterCompletion: reviewViewModel.selectExistingOrFirstDraft,
      switchView
    });
    const ingestSupportController = factoryRoot.WikiIngestSupportController.create({
      $: query,
      localStorage: localStorageRef,
      uploaderCacheKey,
      lastUploaderKey,
      escapeHtml,
      ingestViewModel,
      apiBase,
      apiClient,
      render,
      ingestSupportView: factoryRoot.WikiIngestSupportView.create({ query, escapeHtml })
    });
    const appIngestShellController = factoryRoot.WikiAppIngestShellController.create({
      query,
      ingestViewModel,
      ingestSupportController,
      render,
      renderDrafts,
      switchView
    });
    const adminRenderController = factoryRoot.WikiAdminRenderController.create({
      $: query,
      getCurrentView,
      adminViewModel,
      renderAdmin
    });
    const adminPageController = factoryRoot.WikiAppAdminPageController.create({
      query,
      apiBase,
      getCurrentView,
      getConnectors: () => connectors,
      getState,
      getCompanyTaxonomy,
      adminViewModel,
      authViewModel,
      appViewModel,
      adminRenderController,
      userManagementDraftController,
      isCurrentUserAdmin,
      hydrateWikiLintStatus,
      escapeHtml
    });
    const appAdminHydrationController = factoryRoot.WikiAppAdminHydrationController.create({
      apiBase,
      apiClient,
      stateClient,
      adminViewModel,
      getCurrentView,
      renderAdmin,
      logger
    });

    return {
      jobSummaryController,
      authController,
      appShellSupportController,
      renderSchedulerController,
      backgroundJobController,
      ingestSupportController,
      appIngestShellController,
      adminRenderController,
      adminPageController,
      appAdminHydrationController
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppSupportControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
