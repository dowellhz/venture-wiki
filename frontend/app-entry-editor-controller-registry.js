(function initWikiAppEntryEditorControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      queryAll,
      documentRef,
      windowRef = global,
      requestAnimationFrameRef,
      apiBase = "",
      apiClient,
      ingestClient,
      stateClient,
      getState,
      getDisplayState,
      setState,
      getCurrentView,
      setSelectedEntryId,
      getSelectedDraftId,
      setSelectedDraftId,
      setWikiDirectoryType,
      getActiveEntrySourceType,
      appViewModel,
      qaViewModel,
      entryDetailViewModel,
      reviewViewModel,
      ingestViewModel,
      localDraftModel,
      usCompanyModule,
      appDashboardView,
      entrySharedModel,
      entryDetailController,
      templates = {},
      navIcon,
      escapeHtml,
      excerpt,
      formatDisplayTimestamp,
      formatSourceTimestamp,
      shortenCitationUrl,
      formatRichText,
      formatEditorText,
      summarizeCompanyIntroSection,
      syncCompanyIntroSection,
      parseCompanyAliases,
      cssEscape,
      inlineEditLabel,
      renderCurrentEntrySurface,
      renderEntryDetail,
      render,
      saveState,
      switchView,
      id,
      now,
      apiPath,
      alertUser = () => {},
      confirmUser = () => false,
      navigateTo = () => {},
      isCurrentUserAdmin = () => false,
      logger
    } = deps;

    const richTextEditorController = factoryRoot.WikiRichTextEditorController.create({
      $: query,
      $$: queryAll,
      escapeHtml,
      formatEditorText,
      summarizeCompanyIntroSection,
      cssEscape,
      editorApi: null,
      richTextEditorView: factoryRoot.WikiRichTextEditorView.create({ escapeHtml }),
      owner: windowRef
    });
    const inlineEntryEditorController = factoryRoot.WikiAppInlineEntryEditorController.create({
      query,
      entryDetailViewModel,
      richTextEditorController,
      escapeHtml,
      formatEditorText
    });
    const reviewInboxController = factoryRoot.WikiReviewInboxController?.create
      ? factoryRoot.WikiReviewInboxController.create({
          query,
          apiClient,
          isCurrentUserAdmin,
          view: factoryRoot.WikiReviewInboxView.create({ escapeHtml })
        })
      : null;
    const reviewRenderController = factoryRoot.WikiAppReviewRenderController.create({
      query,
      templates,
      getState,
      setState,
      getSelectedDraftId,
      setSelectedDraftId,
      stateClient,
      ingestViewModel,
      reviewViewModel,
      richTextEditorController,
      syncCompanyIntroSection,
      escapeHtml,
      formatRichText,
      formatEditorText,
      excerpt,
      formatDisplayTimestamp,
      getAuditEvents: () => appViewModel.getAuditEvents(),
      reviewInboxController
    });
    const entryEditController = factoryRoot.WikiEntryEditController.create({
      $: query,
      $$: queryAll,
      apiBase,
      apiClient,
      getState,
      setState,
      templates,
      entryDetailViewModel,
      syncCompanyIntroSection,
      formatEditorText,
      escapeHtml,
      parseCompanyAliases,
      formatCompanyAliasesForEdit: entrySharedModel.formatCompanyAliasesForEdit,
      inlineEditLabel,
      now,
      saveState,
      render,
      bindEntryCompanyIntroSync: richTextEditorController.bindEntryCompanyIntroSync,
      mountEntryCompanyIntroEditor: richTextEditorController.mountEntryCompanyIntroEditor,
      mountEntrySectionEditors: richTextEditorController.mountEntrySectionEditors,
      alertUser,
      appViewModel,
      refreshUsCompanyDetail: async (companyId) => {
        await usCompanyModule.openCompanyDetail(companyId, { force: true, syncUrl: false });
      },
      refreshEntryRelations: (entry) => entryDetailController?.refreshEntryRelations?.(entry),
      setSelectedEntryId,
      setWikiDirectoryType,
      entryEditView: factoryRoot.WikiEntryEditView.create({
        query: (selector) => {
          if (selector === "#entryDetail" && getCurrentView() === "us") return query("#usCompanyDirectoryView");
          return query(selector);
        },
        escapeHtml,
        formatEditorText
      })
    });
    const entryActionController = factoryRoot.WikiEntryActionController.create({
      $: query,
      apiBase,
      apiClient,
      apiPath,
      getState,
      getDisplayState,
      setState,
      appViewModel,
      entryDetailViewModel,
      saveState,
      id,
      now,
      buildSections: localDraftModel.buildSections,
      personFactModel: factoryRoot.WikiPersonFactModel.create({ now, id }),
      switchView,
      render,
      renderEntryDetail: renderCurrentEntrySurface,
      renderBackendStatus: appDashboardView.renderBackendStatus,
      confirmUser,
      alertUser,
      setSelectedEntryId,
      setWikiDirectoryType,
      navigateTo
    });
    const entrySourceManager = factoryRoot.WikiEntrySourceManager.create({
      getState,
      setState,
      apiClient,
      ingestClient,
      stateClient,
      apiBase,
      selectors: { $: query, $$: queryAll },
      id,
      now,
      summarize: localDraftModel.summarize,
      citationRefsForSource: (source) => factoryRoot.WikiEntryDetailModel.citationRefsForSource(source, entrySharedModel.entryDetailModelDeps()),
      escapeHtml,
      saveState,
      render,
      renderBackendStatus: appDashboardView.renderBackendStatus,
      setBackendAvailable: appViewModel.setBackendAvailable,
      markEntrySourceDirty: entryDetailViewModel.markSourceDirty,
      isEntrySourceDirty: entryDetailViewModel.isSourceDirty,
      logger,
      entrySourceManagerView: factoryRoot.WikiEntrySourceManagerView.create({ query, queryAll, escapeHtml, cssEscape })
    });
    const entrySourceViewBase = factoryRoot.WikiEntrySourceView.create({
      $: query,
      getState,
      entryDetailViewModel,
      escapeHtml,
      formatSourceTimestamp,
      shortenCitationUrl,
      shouldShowIgnoreSourceWarning: entrySharedModel.shouldShowIgnoreSourceWarning,
      sourceRowAnchor: entrySharedModel.sourceRowAnchor,
      ensureEntryDetailHydrated: entryDetailController.ensureEntryDetailHydrated,
      isReadOnlyResearchReport: entrySharedModel.isReadOnlyResearchReport,
      updateRegenerateButtonState: entrySourceManager.updateRegenerateButtonState,
      getActiveEntrySourceType
    });
    const entrySourceView = factoryRoot.WikiEntrySourceSimilarityReferenceDecorator?.decorate?.(
      entrySourceViewBase,
      {
        getSimilarityReferences: entryDetailController.getSimilarityReferences,
        escapeHtml
      }
    ) || entrySourceViewBase;
    const appEntrySourceActionsController = factoryRoot.WikiAppEntrySourceActionsController.create({
      queryAll,
      cssEscape,
      entryDetailModel: factoryRoot.WikiEntryDetailModel,
      entrySharedModel,
      entryDetailViewModel,
      entrySourceView,
      entrySourceManager,
      renderEntryDetail
    });
    const entryQaView = factoryRoot.WikiEntryQaView.create({
      documentRef,
      requestAnimationFrameRef,
      qaViewModel,
      escapeHtml,
      formatRichText,
      navIcon,
      shortenCitationUrl,
      sourceArchiveRelativeFile: entrySharedModel.sourceArchiveRelativeFile,
      dedupeEntryQaCitations: entrySharedModel.dedupeEntryQaCitations,
      citationDisplayUrl: entrySharedModel.citationDisplayUrl,
      entryQaCitationCode: entrySharedModel.entryQaCitationCode
    });

    return {
      richTextEditorController,
      inlineEntryEditorController,
      reviewRenderController,
      reviewInboxController,
      entryEditController,
      entryActionController,
      entrySourceManager,
      entrySourceView,
      appEntrySourceActionsController,
      entryQaView
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEntryEditorControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
