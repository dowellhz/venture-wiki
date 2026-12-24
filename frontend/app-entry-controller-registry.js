(function initWikiAppEntryControllerRegistry(global) {
  function create(deps = {}) {
    const {
      factoryRoot = global,
      query,
      documentRef,
      nodeFilter,
      apiBase = "",
      apiClient,
      stateClient,
      getState,
      setState,
      getCurrentView,
      getSelectedEntryId,
      setSelectedEntryId,
      appViewModel,
      authViewModel,
      qaViewModel,
      entryDetailViewModel,
      usCompanyModule,
      renderBreadcrumb,
      categoryIcon,
      utilityIcon,
      escapeHtml,
      excerpt,
      formatAuditTime,
      formatDisplayTimestamp,
      browserFileDownloadUrl,
      formatIntroParagraphs,
      formatRichText,
      formatMarkdownDocument,
      formatFinancialDataText,
      formatFinancialDataStructure,
      formatFinancingHistoryText,
      formatStructuredContentCharts,
      formatFinancingGrowthCharts,
      sourceReferenceCode,
      buildEntrySourceRows,
      entryReferenceCode,
      renderLiveEntryBanner,
      renderEntryInlineEdit,
      renderEntryQaFloat,
      renderEntrySourceChips,
      renderCurrentEntrySurface,
      renderQa,
      renderAdmin,
      deferRender,
      mountInlineEntryEditor,
      apiPath,
      hydrateAuditEvents,
      isCurrentUserAdmin
    } = deps;

    const entrySharedModel = factoryRoot.WikiEntrySharedModel.create({
      getState,
      buildEntrySourceRows,
      getEntrySourceRows: entryDetailViewModel.getEntrySourceRows,
      sourceReferenceCode,
      sourceArchiveUrl: (sourceId, file, options = {}) => apiClient
        ? apiClient.sourceArchiveUrl(sourceId, file, options)
        : apiPath(`/api/source-archive?sourceId=${encodeURIComponent(sourceId)}&file=${encodeURIComponent(file)}${options.download ? "&download=1" : ""}`),
      browserFileDownloadUrl
    });
    const entryContentRenderer = factoryRoot.WikiEntryContentRenderer.create({
      documentRef,
      nodeFilter,
      entrySharedModel,
      getEntrySourceRows: entryDetailViewModel.getEntrySourceRows,
      dedupeEntrySourceRows: entrySharedModel.dedupeEntrySourceRows,
      sourceReferenceCode,
      sourceRowAnchor: entrySharedModel.sourceRowAnchor,
      formatIntroParagraphs,
      formatRichText,
      formatMarkdownDocument,
      formatFinancialDataText,
      formatFinancialDataStructure,
      formatFinancingHistoryText,
      formatStructuredContentCharts,
      formatFinancingGrowthCharts,
      markdownRenderer: factoryRoot.WikiMarkdownRenderer,
      entryFormatting: factoryRoot.WikiEntryFormatting
    });
    const entryVersionController = factoryRoot.WikiEntryVersionController.create({
      apiClient,
      escapeHtml,
      formatDisplayTimestamp,
      formatRichText,
      stripDisplaySourceMarkers: entryContentRenderer.stripDisplaySourceMarkers,
      formatEntrySection: entryContentRenderer.formatEntrySection,
      renderEntryDetail: () => renderCurrentEntrySurface(),
      isCurrentUserAdmin,
      getCurrentUsername: authViewModel.getCurrentUsername,
      getState,
      setState,
      getSelectedEntryId,
      appViewModel,
      setSelectedEntryId,
      pageSize: 20
    });
    const entryDetailController = factoryRoot.WikiEntryDetailController.create({
      escapeHtml,
      formatRichText,
      stripDisplaySourceMarkers: entryContentRenderer.stripDisplaySourceMarkers,
      formatEntrySection: entryContentRenderer.formatEntrySection,
      renderEntryInlineEdit,
      renderEntryFieldVersionPanel: entryVersionController.renderEntryFieldVersionPanel,
      renderEntryVersionPanel: entryVersionController.renderEntryVersionPanel,
      renderEntryMainBody: entryContentRenderer.renderEntryMainBody,
      renderEntryQaFloat,
      renderEntrySourceChips,
      renderCompanyAliasTags: (entry) => entrySharedModel.renderCompanyAliasTags(entry, escapeHtml),
      formatCompanyAliasesForEdit: entrySharedModel.formatCompanyAliasesForEdit,
      renderBreadcrumb,
      renderLiveEntryBanner,
      entryReferenceCode,
      sourceReferenceCode,
      sourceRowAnchor: entrySharedModel.sourceRowAnchor,
      buildEntryToc: factoryRoot.WikiEntryDetailModel.buildEntryToc,
      apiBase,
      apiClient,
      stateClient,
      entryDetailViewModel,
      documentRef,
      scheduleDeferredRender: deferRender,
      getState,
      setState,
      getCurrentView,
      getSelectedEntryId,
      getSelectedUsCompanyId: () => usCompanyModule?.viewModel?.getRenderState?.().selectedCompanyId || "",
      renderEntryDetail: () => renderCurrentEntrySurface(),
      isCurrentUserAdmin
    });
    const usCompanyBridge = factoryRoot.WikiAppUsCompanyBridge.create({
      usCompanyModule,
      entryDetailController,
      getState,
      setState,
      escapeHtml,
      formatAuditTime,
      formatRichText,
      categoryIcon,
      utilityIcon,
      renderBreadcrumb,
      mountInlineEntryEditor
    });
    const appSourceController = factoryRoot.WikiAppSourceController.create({
      query,
      apiClient,
      getSources: () => getState().sources,
      escapeHtml,
      formatRichText,
      excerpt,
      formatAuditTime,
      formatDisplayTimestamp
    });
    const editorControllers = factoryRoot.WikiAppEntryEditorControllerRegistry.create({
      ...deps,
      entrySharedModel,
      entryDetailController
    });
    const qaController = factoryRoot.WikiQaController.create({
      $: query,
      id: deps.id,
      apiClient,
      hydrateAuditEvents,
      renderQa,
      renderAdmin,
      renderEntryDetail: renderCurrentEntrySurface,
      renderEntryQaFloat,
      getEntryQaView: () => editorControllers.entryQaView,
      openSourceArchive: appSourceController.openSourceArchive,
      getState,
      getQaResult: qaViewModel.getQaResult,
      setQaResult: qaViewModel.setQaResult,
      getQaMessages: qaViewModel.getQaMessages,
      setQaMessages: qaViewModel.setQaMessages,
      getEntryQaState: qaViewModel.getEntryQaState,
      setEntryQaState: qaViewModel.setEntryQaState,
      getEntryQaHistory: qaViewModel.getEntryQaHistory,
      setEntryQaHistory: qaViewModel.setEntryQaHistory
    });

    return {
      entrySharedModel,
      entryContentRenderer,
      entryVersionController,
      entryDetailController,
      usCompanyBridge,
      appSourceController,
      qaController,
      ...editorControllers
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEntryControllerRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
