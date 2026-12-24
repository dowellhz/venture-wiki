(function initWikiAppWorkflowControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      documentRef,
      apiBase = "",
      apiClient,
      wikiDirectoryClient,
      logger,
      templates = {},
      investmentFieldTaxonomy = [],
      escapeHtml,
      renderBreadcrumb,
      navIcon,
      utilityIcon,
      categoryIcon,
      parseTimestampMs,
      resolveEntryIngestedAt,
      formatDisplayTimestamp,
      formatCompanyAliases,
      id,
      now,
      getDisplayState,
      getState,
      setState,
      getUiState,
      setUiState,
      getSelectedDraftId,
      setSelectedDraftId,
      getCurrentView,
      getSelectedEntryId,
      getWikiDirectoryType,
      setSelectedEntryId,
      setWikiDirectoryType,
      buildEntrySourceRows,
      entrySourceTypeLabel,
      normalizeCompanyLookupName,
      parseCompanyAliases,
      readDraftForm,
      syncCompanyIntroSection,
      normalizeTimestamp,
      switchView,
      render,
      renderBackendStatus,
      alertUser,
      onPersonDuplicateReviewResolved,
      selectPublishedEntryRoute,
      syncUrlState,
      renderWikiRoute,
      globalSearchController,
      rememberUploader,
      hydrateServerState,
      appViewModel
    } = deps;

    const companyDirectoryModel = factoryRoot.WikiCompanyDirectoryModel.create({
      parseTimestampMs,
      resolveEntryIngestedAt,
      formatDisplayTimestamp,
      formatCompanyAliases,
      investmentFieldTaxonomy
    });
    const personDirectoryModel = factoryRoot.WikiPersonDirectoryModel.create({
      companyDirectoryModel,
      personFactModel: factoryRoot.WikiPersonFactModel.create({ now, id })
    });
    let wikiDirectoryViewModel = null;
    function getCompanyTaxonomy() {
      return wikiDirectoryViewModel.getCompanyTaxonomy();
    }
    function getCompanyEntryLevel1Categories(entry) {
      return companyDirectoryModel.getCompanyEntryLevel1Categories(entry, getCompanyTaxonomy());
    }
    function formatCompanyCategoryText(entry) {
      return companyDirectoryModel.formatCompanyCategoryText(entry, getCompanyTaxonomy());
    }

    const localDraftModel = factoryRoot.WikiLocalDraftModel.create({
      templates,
      getCompanyTaxonomy,
      getDraftCount: () => (getState().drafts || []).length
    });
    wikiDirectoryViewModel = factoryRoot.WikiDirectoryViewModel.create({
      getState: getDisplayState,
      getUiState,
      setUiState,
      getSearchQuery: () => "",
      templates,
      companyDirectoryModel,
      personDirectoryModel,
      isDirectoryDataLoading: () => Boolean(apiBase) && !appViewModel?.getBackendHydrated?.(),
      getCompanyCurrentStage: companyDirectoryModel.getCompanyCurrentStage,
      getCompanyEntryLevel1Categories
    });
    const wikiDirectoryView = factoryRoot.WikiDirectoryView.create({
      viewModel: wikiDirectoryViewModel,
      escapeHtml,
      renderBreadcrumb,
      navIcon,
      utilityIcon,
      categoryIcon,
      formatEntryIngestTime: companyDirectoryModel.formatEntryIngestTime,
      formatCompanyCategoryText,
      getCompanyCurrentStage: companyDirectoryModel.getCompanyCurrentStage,
      getCompanyTaxonomy,
      countCompaniesInLevel2: wikiDirectoryViewModel.countCompaniesInLevel2,
      buildPaginationPages: companyDirectoryModel.buildPaginationPages
    });
    const ingestViewModel = factoryRoot.WikiIngestViewModel.create({
      id,
      now,
      getSelectedDraftId,
      setSelectedDraftId
    });
    const ingestPendingFactory = factoryRoot.WikiAppIngestPendingFactory.create({ ingestViewModel });
    const entryDetailViewModel = factoryRoot.WikiEntryDetailViewModel.create({
      getState: getDisplayState,
      getUiState,
      setUiState,
      entryDetailModel: factoryRoot.WikiEntryDetailModel,
      buildEntrySourceRows,
      entrySourceTypeLabel,
      normalizeCompanyLookupName,
      parseCompanyAliases,
      getIngestPending: ingestViewModel.getPending
    });
    const reviewViewModel = factoryRoot.WikiReviewViewModel.create({
      getDrafts: () => getState().drafts,
      getEntries: () => getState().entries,
      getSources: () => getState().sources,
      getIngestPending: ingestViewModel.getPending,
      getPersonDuplicateReviewQueue: () => getState().personDuplicateReviewQueue || [],
      getSelectedDraftId,
      setSelectedDraftId,
      normalizeEntryName: normalizeCompanyLookupName,
      syncCompanyIntroSection
    });
    const localDraftController = factoryRoot.WikiLocalDraftController.create({
      getState,
      setState,
      reviewViewModel,
      localDraftModel,
      id,
      now
    });
    const reviewActionController = factoryRoot.WikiReviewActionController.create({
      apiBase,
      apiClient,
      getState,
      setState,
      getSelectedDraftId,
      reviewViewModel,
      appViewModel: deps.appViewModel,
      readDraftForm,
      syncCompanyIntroSection,
      id,
      now,
      normalizeTimestamp,
      switchView,
      render,
      renderBackendStatus,
      alertUser,
      onPersonDuplicateReviewResolved,
      getWikiDirectoryType,
      selectPublishedEntryRoute,
      setSelectedEntryId,
      setWikiDirectoryType
    });
    const companyDirectoryPageController = factoryRoot.WikiCompanyDirectoryPageController.create({
      $: query,
      documentRef,
      wikiDirectoryViewModel,
      wikiDirectoryView,
      wikiDirectoryClient,
      syncUrlState,
      renderWikiRoute,
      renderGlobalSearchMain: globalSearchController.renderGlobalSearchMain,
      renderTypeDirectory: wikiDirectoryView.renderTypeDirectory,
      renderWikiHomeDirectory: wikiDirectoryView.renderWikiHomeDirectory,
      getCurrentView,
      getSelectedEntryId,
      getWikiDirectoryType,
      hasSubmittedSearch: globalSearchController.hasSubmittedSearch,
      logger,
      companyDirectoryPageView: factoryRoot.WikiCompanyDirectoryPageView.create({
        query,
        documentRef,
        wikiDirectoryView
      })
    });
    const batchIngestController = factoryRoot.WikiBatchIngestController.create({
      $: query,
      apiClient,
      apiBase,
      escapeHtml,
      rememberUploader,
      hydrateServerState,
      switchView,
      renderApp: render,
      batchIngestView: factoryRoot.WikiBatchIngestView.create({ escapeHtml })
    });

    return {
      companyDirectoryModel,
      personDirectoryModel,
      localDraftModel,
      wikiDirectoryViewModel,
      wikiDirectoryView,
      ingestViewModel,
      createIngestPending: ingestPendingFactory.createIngestPending,
      createRegeneratePending: ingestPendingFactory.createRegeneratePending,
      createLintResearchPending: ingestPendingFactory.createLintResearchPending,
      entryDetailViewModel,
      reviewViewModel,
      localDraftController,
      reviewActionController,
      companyDirectoryPageController,
      batchIngestController
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppWorkflowControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
