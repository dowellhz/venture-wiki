(function initWikiAppDelegateController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      appUtilityController,
      clientLogService,
      initialStateFactory,
      stateSchemaVersion = "",
      companyTaxonomy = [],
      getRefs = () => ({})
    } = deps;

    const refs = () => getRefs() || {};
    const taxonomy = () => refs().wikiDirectoryViewModel.getCompanyTaxonomy();

    function deferRender(callback) {
      if (typeof callback !== "function") return;
      const schedule = global.requestAnimationFrame || ((run) => global.setTimeout(run, 0));
      schedule(() => callback());
    }

    return {
      id: (prefix) => appUtilityController.id(prefix),
      now: () => appUtilityController.now(),
      apiPath: (path) => appUtilityController.apiPath(path),
      cssEscape: (value) => appUtilityController.cssEscape(value),
      readInputValue: (selector) => appUtilityController.readInputValue(selector),
      formatTokenCount: (value) => appUtilityController.formatTokenCount(value),
      sendClientLog: (event, detail = {}) => clientLogService.send(event, detail),
      seedState: () => initialStateFactory.createDefaultState({
        schemaVersion: stateSchemaVersion,
        companyTaxonomy
      }),
      deferRender,
      renderLiveEntryBanner: (entryId) => refs().appEntrySurfaceController.renderLiveEntryBanner(entryId),
      setIngestPendingStage: (index, message) => refs().appIngestShellController.setPendingStage(index, message),
      failIngestPending: (message) => refs().appIngestShellController.failPending(message),
      cancelIngestPending: () => refs().appIngestShellController.cancelPending(),
      rememberUploader: (name) => refs().appIngestShellController.rememberUploader(name),
      saveState: () => refs().appStateSyncController.saveState(),
      hydrateServerState: () => refs().appShellController.hydrateServerState(),
      hydrateAuditEvents: () => refs().appStateSyncController.hydrateAuditEvents(20),
      hydrateAuthUsers: () => refs().authController.hydrateAuthUsers(),
      isCurrentUserAdmin: () => refs().authController.isCurrentUserAdmin(),
      render: (options = {}) => refs().appShellController.render(options),
      ensureAuthUsersForCurrentView: () => refs().appShellSupportController.ensureAuthUsersForCurrentView(),
      cleanupReviewUpdateLogPanel: () => refs().appShellSupportController.cleanupReviewUpdateLogPanel(),
      syncIngestForms: () => refs().appIngestShellController.syncForms(),
      selectedIndustryResearchTemplate: () => refs().appIngestShellController.selectedIndustryResearchTemplate(),
      industryResearchTemplateLabel: (value) => refs().appIngestShellController.industryResearchTemplateLabel(value),
      openIngestForType: (type) => refs().appResidualActionController.openIngestForType(type),
      renderEntryDetail: (options = {}) => refs().entryDetailPageController.renderEntryDetail(options),
      renderCurrentEntrySurface: (options = {}) => refs().appEntrySurfaceController.renderCurrentEntrySurface(options),
      renderMissingEntryDetail: (entryId) => refs().appEntrySurfaceController.renderMissingEntryDetail(entryId),
      renderEntryDetailFromLiveUpdate: () => refs().appEntrySurfaceController.renderEntryDetailFromLiveUpdate(),
      rebuildResearchGraph: (entryId) => refs().appEntrySurfaceController.rebuildResearchGraph(entryId),
      renderEntryQaFloat: (entry) => refs().appEntrySurfaceController.renderEntryQaFloat(entry),
      setCompanyStageFilter: (stage, checked) => {
        const { wikiDirectoryViewModel } = refs();
        if (!wikiDirectoryViewModel.setCompanyStageFilter(stage, checked)) return;
        wikiDirectoryViewModel.invalidateCompanyDirectoryCache();
        deferRender(refs().wikiRouteActionsController.renderCompanyDirectoryPageRoute);
      },
      setCompanyCategoryFilter: (category, checked) => {
        const { wikiDirectoryViewModel } = refs();
        if (!wikiDirectoryViewModel.setCompanyCategoryFilter(category, checked)) return;
        wikiDirectoryViewModel.invalidateCompanyDirectoryCache();
        deferRender(refs().wikiRouteActionsController.renderCompanyDirectoryPageRoute);
      },
      getCompanyTaxonomy: taxonomy,
      normalizeCompanyTaxonomy: (value) => refs().companyDirectoryModel.normalizeCompanyTaxonomy(value),
      buildEntrySourceRows: (sources, entry = null) => refs().appEntrySourceActionsController.buildEntrySourceRows(sources, entry),
      setEntrySourceTypeFilter: (type) => refs().appEntrySourceActionsController.setEntrySourceTypeFilter(type),
      renderEntrySourceChips: (entry, options = {}) => refs().appEntrySourceActionsController.renderEntrySourceChips(entry, options),
      sourceReferenceCode: (entry, source, ref) => refs().appEntrySourceActionsController.sourceReferenceCode(entry, source, ref),
      entryReferenceCode: (entry) => refs().appEntrySourceActionsController.entryReferenceCode(entry),
      renderEntryInlineEdit: (entry, target) => refs().inlineEntryEditorController.renderEntryInlineEdit(entry, target),
      mountInlineEntryEditor: () => refs().inlineEntryEditorController.mountInlineEntryEditor(),
      inlineEditLabel: (kind) => refs().inlineEntryEditorController.inlineEditLabel(kind),
      parseCompanyAliases: (value) => refs().entrySharedModel.parseCompanyAliases(value),
      formatCompanyAliases: (entry) => refs().entrySharedModel.formatCompanyAliases(entry),
      commitPendingEntrySources: (entryId, options = {}) => refs().appEntrySourceActionsController.commitPendingEntrySources(entryId, options),
      ensureTrailingUrlInput: (entryId) => refs().appEntrySourceActionsController.ensureTrailingUrlInput(entryId),
      ensureTrailingFileInput: (entryId) => refs().appEntrySourceActionsController.ensureTrailingFileInput(entryId),
      renderDrafts: () => refs().reviewRenderController.renderDrafts(),
      renderQa: () => refs().auxiliaryPageRenderer.renderQa(),
      renderPipeline: () => refs().auxiliaryPageRenderer.renderPipeline(),
      renderAdmin: () => refs().adminPageController.renderAdmin(),
      hydrateWikiLintStatus: () => refs().appAdminHydrationController.hydrateWikiLintStatus(),
      renderFinancingRadar: () => refs().financingRadarActionController.renderFinancingRadarView({
        escapeHtml: refs().escapeHtml,
        formatAuditTime: refs().formatAuditTime
      }),
      renderUsCompanyRadar: () => refs().usCompanyBridge.renderRadar(),
      renderUsCompanyDirectory: () => refs().usCompanyBridge.renderDirectory(),
      mergeUsCompanyDetailPayload: (payload = {}) => refs().usCompanyBridge?.mergeDetailPayload?.(payload),
      readDraftForm: (draft) => refs().entryEditController.readDraftForm(draft),
      selectCompanyDirectoryRoute: ({ level1 = "", level2 = "", layout = refs().companyDirectoryLayout, page = 1 } = {}) => {
        refs().appViewModel.selectCompanyDirectoryRoute({ level1, level2, layout, page });
      },
      selectCompletedEntryRoute: (result = {}, fallbackEntryId = "", fallbackCompanyName = "") => {
        return refs().appRouteController.selectCompletedEntryRoute(result, fallbackEntryId, fallbackCompanyName);
      },
      normalizeCompanyLookupName: (value) => refs().entrySharedModel.normalizeCompanyLookupName(value),
      renderWikiRoute: () => refs().wikiRouteActionsController.renderWikiRoute(),
      renderWikiEntryRoute: (options = {}) => refs().wikiRouteActionsController.renderWikiEntryRoute(options),
      renderWikiDirectoryRoute: () => refs().wikiRouteActionsController.renderWikiDirectoryRoute(),
      renderWikiDirectoryPageRoute: () => refs().wikiRouteActionsController.renderWikiDirectoryPageRoute(),
      renderCompanyDirectoryPageRoute: () => refs().wikiRouteActionsController.renderCompanyDirectoryPageRoute(),
      fillCompanyListRoute: () => refs().wikiRouteActionsController.fillCompanyListRoute(),
      switchView: (view, options = {}) => refs().appShellController.switchView(view, options),
      enforceViewPermissions: () => refs().appShellController.enforceCurrentViewPermissions(),
      renderNavigationPermissions: () => refs().appShellSupportController.renderNavigationPermissions(),
      syncUrlState: (options = {}) => refs().appRouteController.syncUrlState(options),
      applyRouteFromUrl: (options = {}) => refs().appRouteController.applyRouteFromUrl(options),
      canAccessView: (view) => {
        const { appShellSupportController, authViewModel, isCurrentUserAdmin } = refs();
        return appShellSupportController?.canAccessView(view)
          ?? (view !== "admin" || !apiBase || authViewModel.getAuthState().loading || isCurrentUserAdmin());
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppDelegateController = api;
})(typeof window !== "undefined" ? window : globalThis);
