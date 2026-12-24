(function initWikiAppEventBindingController(global) {
  function create(deps = {}) {
    const {
      query,
      documentRef = global.document,
      logger,
      appEvents = global.WikiAppEvents,
      appActionsController = global.WikiAppActionsController,
      appViewModel,
      stateClient,
      wikiDirectoryViewModel,
      readCurrentView = () => "",
      readWikiDirectoryType = () => "",
      readDirectoryLevel1 = () => "",
      readDirectoryLevel2 = () => "",
      readDirectoryLayout = () => "cards",
      readCompanyDirectoryLevel1 = () => "",
      readCompanyDirectoryLevel2 = () => "",
      readCompanyDirectoryLayout = () => "cards",
      readResearchGraphFilter = () => null,
      selectCompanyDirectoryRoute = () => {},
      switchView = () => {},
      renderWikiRoute = () => {},
      renderWikiEntryRoute = () => {},
      renderWikiDirectoryRoute = () => {},
      renderWikiDirectoryPageRoute = () => {},
      renderCompanyDirectoryPageRoute = () => {},
      syncUrlState = () => {},
      render = () => {},
      deferRender = (callback) => callback?.(),
      clearGlobalSearch = () => {},
      hydrateFinancingRadarStatus = () => {},
      hydrateUsCompanyRadarStatus = () => {},
      appActions = {},
      entryActions = {},
      reviewActions = {},
      ingestActions = {},
      qaActions = {},
      adminActions = {}
    } = deps;

    function createActions() {
      return appActionsController.create({
        appViewModel,
        stateClient,
        wikiDirectoryViewModel,
        getCurrentView: readCurrentView,
        getWikiDirectoryType: readWikiDirectoryType,
        getDirectoryLevel1: readDirectoryLevel1,
        getDirectoryLevel2: readDirectoryLevel2,
        getDirectoryLayout: readDirectoryLayout,
        getCompanyDirectoryLevel1: readCompanyDirectoryLevel1,
        getCompanyDirectoryLevel2: readCompanyDirectoryLevel2,
        getCompanyDirectoryLayout: readCompanyDirectoryLayout,
        getResearchGraphFilter: readResearchGraphFilter,
        selectWikiHomeRoute: appViewModel.selectWikiHomeRoute,
        selectWikiTypeRoute: appViewModel.selectWikiTypeRoute,
        selectCompanyDirectoryRoute,
        selectEntryRoute: appViewModel.selectEntryRoute,
        switchView,
        renderWikiRoute,
        renderWikiEntryRoute,
        renderWikiDirectoryRoute,
        renderWikiDirectoryPageRoute,
        renderCompanyDirectoryPageRoute,
        syncUrlState,
        render,
        deferRender,
        clearGlobalSearch,
        hydrateFinancingRadarStatus,
        hydrateUsCompanyRadarStatus,
        ...appActions,
        renderEntryDetail: appActions.renderCurrentEntrySurface,
        approveDraft: reviewActions.approveDraft,
        autoFixSelectedDraft: reviewActions.autoFixSelectedDraft,
        rejectDraft: reviewActions.rejectDraft,
        approvePersonDuplicateReview: reviewActions.approvePersonDuplicateReview,
        rejectPersonDuplicateReview: reviewActions.rejectPersonDuplicateReview,
        subscribeWeeklyFinancingEmail: adminActions.subscribeWeeklyFinancingEmail,
        processIngestion: ingestActions.processIngestion,
        processPaperAnalysis: ingestActions.processPaperAnalysis,
        processProspectusAnalysis: ingestActions.processProspectusAnalysis,
        researchCompany: ingestActions.researchCompany,
        askQuestion: qaActions.askQuestion,
        clearQaHistory: qaActions.clearQaHistory,
        fillQaQuestion: qaActions.fillQaQuestion,
        toggleEntryQa: qaActions.toggleEntryQa,
        updateEntryQaDraft: qaActions.updateEntryQaDraft,
        askEntryQuestion: qaActions.askEntryQuestion,
        openEntryQaSource: qaActions.openEntryQaSource,
        createManualEntry: entryActions.createManualEntry
      });
    }

    function bind() {
      return appEvents.bind({
        $: query,
        document: documentRef,
        logger,
        actions: createActions()
      });
    }

    return { bind, createActions };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEventBindingController = api;
})(typeof window !== "undefined" ? window : globalThis);
