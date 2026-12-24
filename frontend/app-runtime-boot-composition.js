(function initWikiAppRuntimeBootComposition(global) {
  function createBootDeps(ctx, refs, d) {
    return {
      query: ctx.query, documentRef: ctx.documentRef, windowRef: ctx.windowRef, apiBase: ctx.apiBase,
      appVersion: "v0.8-js", logger: ctx.logger, appViewModel: ctx.appViewModel,
      stateClient: ctx.stateClient, wikiDirectoryViewModel: refs.wikiDirectoryViewModel,
      controllers: {
        appSourceController: refs.appSourceController, globalSearchController: refs.globalSearchController,
        entryEditController: refs.entryEditController, ingestActionController: refs.ingestActionController,
        adminActionController: refs.adminActionController, entrySourceManager: refs.entrySourceManager,
        entryActionController: refs.entryActionController, usCompanyBridge: refs.usCompanyBridge,
        entryVersionController: refs.entryVersionController, statusController: refs.statusController,
        financingRadarActionController: refs.financingRadarActionController, usCompanyModule: refs.usCompanyModule,
        appResidualActionController: refs.appResidualActionController, batchIngestController: refs.batchIngestController,
        authController: refs.authController, appShellController: refs.appShellController,
        adminRenderController: refs.adminRenderController, entryDetailPageController: refs.entryDetailPageController,
        qaController: refs.qaController, reviewActionController: refs.reviewActionController,
        appRouteController: refs.appRouteController, ingestSupportController: refs.ingestSupportController
      },
      helpers: {
        readCurrentView: ctx.getCurrentView, readWikiDirectoryType: ctx.getWikiDirectoryType,
        readDirectoryLevel1: ctx.readDirectoryLevel1, readDirectoryLevel2: ctx.readDirectoryLevel2,
        readDirectoryLayout: ctx.readDirectoryLayout, readCompanyDirectoryLevel1: ctx.readCompanyDirectoryLevel1,
        readCompanyDirectoryLevel2: ctx.readCompanyDirectoryLevel2, readCompanyDirectoryLayout: ctx.readCompanyDirectoryLayout,
        readResearchGraphFilter: ctx.readResearchGraphFilter, selectCompanyDirectoryRoute: d.selectCompanyDirectoryRoute,
        switchView: d.switchView, renderWikiRoute: d.renderWikiRoute, renderWikiEntryRoute: d.renderWikiEntryRoute,
        renderWikiDirectoryRoute: d.renderWikiDirectoryRoute, renderWikiDirectoryPageRoute: d.renderWikiDirectoryPageRoute,
        renderCompanyDirectoryPageRoute: d.renderCompanyDirectoryPageRoute, syncUrlState: d.syncUrlState,
        render: d.render, deferRender: d.deferRender, syncIngestForms: d.syncIngestForms,
        applyRouteFromUrl: d.applyRouteFromUrl, hydrateServerState: d.hydrateServerState,
        setCompanyStageFilter: d.setCompanyStageFilter, setCompanyCategoryFilter: d.setCompanyCategoryFilter,
        openIngestForType: d.openIngestForType, setEntrySourceTypeFilter: d.setEntrySourceTypeFilter,
        commitPendingEntrySources: d.commitPendingEntrySources, cancelIngestPending: d.cancelIngestPending,
        rebuildResearchGraph: d.rebuildResearchGraph, renderCurrentEntrySurface: d.renderCurrentEntrySurface,
        ensureTrailingUrlInput: d.ensureTrailingUrlInput, ensureTrailingFileInput: d.ensureTrailingFileInput,
        rememberUploader: d.rememberUploader
      }
    };
  }

  const api = { createBootDeps };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppRuntimeBootComposition = api;
})(typeof window !== "undefined" ? window : globalThis);
