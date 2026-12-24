(function () {
  const hydrationResourceApi = resolveModule("./entry-detail-hydration-resource.js", "WikiEntryDetailHydrationResource");
  const sourceStateApi = resolveModule("./entry-detail-source-state.js", "WikiEntryDetailSourceState");
  const companyModelApi = resolveModule("./entry-detail-company-model.js", "WikiEntryDetailCompanyModel");
  const liveUpdatesApi = resolveModule("./entry-detail-live-updates.js", "WikiEntryDetailLiveUpdates");
  const hydrationStateApi = resolveModule("./entry-detail-hydration-state.js", "WikiEntryDetailHydrationState");

  function create(deps = {}) {
    const {
      getState,
      getUiState,
      setUiState,
      entryDetailModel,
      buildEntrySourceRows,
      entrySourceTypeLabel = sourceStateApi.defaultEntrySourceTypeLabel,
      normalizeCompanyLookupName = liveUpdatesApi.defaultNormalizeLookupName,
      parseCompanyAliases = liveUpdatesApi.defaultParseCompanyAliases,
      getIngestPending = () => null,
      now = () => new Date().toISOString()
    } = deps;
    let inlineEdit = null;

    const sourceState = sourceStateApi.create({
      getSources: sources,
      getUiState: ui,
      setUiState,
      entryDetailModel,
      buildEntrySourceRows,
      entrySourceTypeLabel
    });
    const liveUpdates = liveUpdatesApi.create({
      getEntries: entries,
      getIngestPending,
      normalizeCompanyLookupName,
      parseCompanyAliases,
      now
    });
    const companyModel = companyModelApi.create({
      getEntrySourceRows: sourceState.getEntrySourceRows,
      getSources: sources
    });
    const hydrationState = hydrationStateApi.create({
      hydrationResource: hydrationResourceApi?.create?.({ nowIso: now })
    });

    function state() {
      const value = typeof getState === "function" ? getState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function ui() {
      const value = typeof getUiState === "function" ? getUiState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function entries() {
      return Array.isArray(state().entries) ? state().entries : [];
    }

    function sources() {
      return Array.isArray(state().sources) ? state().sources : [];
    }

    function getSelectedEntry() {
      const selectedEntryId = ui().selectedEntryId || "";
      const storedEntry = entries().find((item) => item?.id === selectedEntryId);
      if (!storedEntry) return null;
      return sourceState.deriveEntryRenderMetadata(liveUpdates.applyLiveEntryUpdates(storedEntry));
    }

    function getEntryDetailState() {
      const entry = getSelectedEntry();
      if (!entry) return { entry: null, sectionEntries: [], sourceRows: [], tabs: [], filteredSourceRows: [] };
      const sectionEntries = sourceState.getVisibleEntrySections(entry);
      const sourceRows = sourceState.getEntrySourceRows(entry);
      const tabs = sourceState.getEntrySourceTabs(sourceRows);
      const filteredSourceRows = sourceState.getFilteredEntrySourceRows(sourceRows);
      return { entry, sectionEntries, sourceRows, tabs, filteredSourceRows };
    }

    function getInlineEdit() {
      return inlineEdit;
    }

    function startFieldEdit(entryId, kind) {
      inlineEdit = { entryId, kind };
      return inlineEdit;
    }

    function startSectionEdit(entryId, title) {
      inlineEdit = { entryId, kind: "section", title };
      return inlineEdit;
    }

    function cancelInlineEdit() {
      inlineEdit = null;
    }

    function isInlineEditTarget(entry, target = {}) {
      if (!inlineEdit || inlineEdit.entryId !== entry?.id || inlineEdit.kind !== target.kind) return false;
      return target.kind !== "section" || inlineEdit.title === target.title;
    }

    return {
      getSelectedEntry,
      deriveEntryRenderMetadata: sourceState.deriveEntryRenderMetadata,
      getEntrySources: sourceState.getEntrySources,
      getVisibleEntrySections: sourceState.getVisibleEntrySections,
      getEntrySourceRows: sourceState.getEntrySourceRows,
      getEntrySourceTabs: sourceState.getEntrySourceTabs,
      getFilteredEntrySourceRows: sourceState.getFilteredEntrySourceRows,
      getEntryDetailState,
      getCompanyEvidenceOverview: companyModel.getCompanyEvidenceOverview,
      setEntrySourceTypeFilter: sourceState.setEntrySourceTypeFilter,
      applyLiveJobProgressEvents: liveUpdates.applyLiveJobProgressEvents,
      applyLiveEntryUpdates: liveUpdates.applyLiveEntryUpdates,
      getLiveEntryUpdates: liveUpdates.getLiveEntryUpdates,
      clearLiveEntryUpdates: liveUpdates.clearLiveEntryUpdates,
      getInlineEdit,
      startFieldEdit,
      startSectionEdit,
      cancelInlineEdit,
      isInlineEditTarget,
      getEntryHydrationStatus: hydrationState.getEntryHydrationStatus,
      setEntryHydrationStatus: hydrationState.setEntryHydrationStatus,
      beginEntryHydration: hydrationState.beginEntryHydration,
      isCurrentEntryHydrationRequest: hydrationState.isCurrentEntryHydrationRequest,
      resolveEntryHydration: hydrationState.resolveEntryHydration,
      failEntryHydration: hydrationState.failEntryHydration,
      getEntryHydrationResource: hydrationState.getEntryHydrationResource,
      shouldHydrateEntryDetail: hydrationState.shouldHydrateEntryDetail,
      getCachedEntryDetail: hydrationState.getCachedEntryDetail,
      storeEntryDetailPayload: hydrationState.storeEntryDetailPayload,
      getPendingSourceUrls: hydrationState.getPendingSourceUrls,
      setPendingSourceUrls: hydrationState.setPendingSourceUrls,
      clearPendingSourceUrls: hydrationState.clearPendingSourceUrls,
      markSourceDirty: hydrationState.markSourceDirty,
      clearSourceDirty: hydrationState.clearSourceDirty,
      isSourceDirty: hydrationState.isSourceDirty,
      getDeferredRender: hydrationState.getDeferredRender,
      setDeferredRender: hydrationState.setDeferredRender,
      entrySourceTypeKey: sourceState.entrySourceTypeKey
    };
  }

  function resolveModule(path, globalName) {
    if (typeof require === "function") return require(path);
    return globalThis[globalName];
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiEntryDetailViewModel = api;
})();
