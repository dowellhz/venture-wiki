(function initWikiEntryDetailController(global) {
  const Result = global.WikiResult || {
    fail: (error, payload = {}) => ({ ok: false, ...payload, error: error?.message || String(error || "Operation failed") })
  };
  const entryModelFactory = global.WikiEntryDetailEntryModel || (typeof require !== "undefined" ? require("./entry-detail-entry-model.js") : {});
  const articleRendererFactory = global.WikiEntryDetailArticleRenderer || (typeof require !== "undefined" ? require("./entry-detail-article-renderer.js") : {});
  const researchGraphControllerFactory = global.WikiEntryDetailResearchGraphController || (typeof require !== "undefined" ? require("./entry-detail-research-graph-controller.js") : {});
  const hydrationControllerFactory = global.WikiEntryDetailHydrationController || (typeof require !== "undefined" ? require("./entry-detail-hydration-controller.js") : {});
  const personProfileViewFactory = global.WikiEntryDetailPersonProfileView || (typeof require !== "undefined" ? require("./entry-detail-person-profile-view.js") : {});
  const relationControllerFactory = global.WikiEntryRelationController || (typeof require !== "undefined" ? require("./entry-relation-controller.js") : {});

  function create(deps) {
    const {
      escapeHtml,
      formatRichText,
      sourceReferenceCode = null,
      sourceRowAnchor = null,
      apiBase = "",
      apiClient = null,
      stateClient = null,
      entryDetailViewModel = null,
      getState = () => ({}),
      setState = () => {},
      getCurrentView = () => "",
      getSelectedEntryId = () => "",
      getSelectedUsCompanyId = () => "",
      documentRef = global.document,
      renderEntryDetail = () => {},
      logger = global.console
    } = deps;
    const entryModel = deps.entryModel || entryModelFactory.create?.();
    const renderLinkIcon = () => `<span class="person-link-icon" aria-hidden="true">↗</span>`;
    const personDetailView = deps.personDetailView || global.WikiPersonDetailView?.create?.({ escapeHtml, renderLinkIcon });
    const personProfileView = deps.personProfileView || personProfileViewFactory.create?.({ escapeHtml, getState, personDetailView });
    const companyView = deps.companyView || global.WikiEntryDetailCompanyView?.create?.({
      escapeHtml,
      formatRichText,
      entryDetailViewModel,
      entryReferenceCode: deps.entryReferenceCode,
      sourceReferenceCode,
      sourceRowAnchor
    });
    const researchReportView = deps.researchReportView || global.WikiEntryResearchReportView?.create?.({ escapeHtml });
    const researchGraphController = deps.researchGraphController || researchGraphControllerFactory.create?.({
      Result,
      apiBase,
      apiClient,
      getCurrentView,
      getSelectedEntryId,
      getSelectedUsCompanyId,
      documentRef,
      renderEntryDetail,
      logger,
      researchReportView
    });
    const relationController = deps.relationController || relationControllerFactory.create?.({
      apiBase,
      apiClient,
      documentRef,
      escapeHtml,
      getCurrentView,
      getSelectedEntryId,
      getSelectedUsCompanyId,
      renderEntryDetail,
      logger
    });
    const articleRenderer = deps.articleRenderer || articleRendererFactory.create?.({
      ...deps,
      entryModel,
      companyView,
      personProfileView,
      renderResearchExecutionSection: (entry) => researchReportView?.renderResearchExecutionSection?.(entry) || "",
      renderResearchGraphSection: (entry) => researchGraphController?.renderResearchGraphSection?.(entry) || "",
      renderEntryRelations: (entry) => relationController?.renderEntryRelations?.(entry) || ""
    });
    const hydrationController = deps.hydrationController || hydrationControllerFactory.create?.({
      apiBase,
      entryDetailViewModel,
      stateClient,
      getState,
      setState,
      getCurrentView,
      getSelectedEntryId,
      renderEntryDetail,
      logger,
      entryDetailRetryDelayMs: Math.max(1000, Number(deps.entryDetailRetryDelayMs || 4000))
    });

    return {
      renderEntryArticle: articleRenderer.renderEntryArticle,
      hydrateDeferredEntrySections: articleRenderer.hydrateDeferredEntrySections,
      ensureEntryDetailHydrated: hydrationController.ensureEntryDetailHydrated,
      hydrateEntryDetail: hydrationController.hydrateEntryDetail,
      restoreCachedEntryDetail: hydrationController.restoreCachedEntryDetail,
      mergeEntryDetailPayload: hydrationController.mergeEntryDetailPayload,
      hydrateResearchGraph: researchGraphController.hydrateResearchGraph,
      rebuildResearchGraph: researchGraphController.rebuildResearchGraph,
      hydrateEntryRelations: relationController?.hydrate,
      refreshEntryRelations: relationController?.refresh,
      getSimilarityReferences: relationController?.getSimilarityReferences
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailController = api;
})(typeof window !== "undefined" ? window : globalThis);
