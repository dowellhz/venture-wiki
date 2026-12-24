(function initWikiAppEntrySourceActionsController(global) {
  function create(deps = {}) {
    const {
      queryAll = () => [],
      cssEscape = (value) => String(value || "").replace(/["\\]/g, "\\$&"),
      entryDetailModel,
      entrySharedModel,
      entryDetailViewModel,
      entrySourceView,
      entrySourceManager,
      renderEntryDetail = () => {}
    } = deps;

    function entryDetailModelDeps(entry = null) {
      return entrySharedModel.entryDetailModelDeps(entry);
    }

    function buildEntrySourceRows(sources, entry = null) {
      return entryDetailModel.buildEntrySourceRows(sources, entryDetailModelDeps(entry));
    }

    function setEntrySourceTypeFilter(type) {
      entryDetailViewModel.setEntrySourceTypeFilter(type);
      renderEntryDetail();
    }

    function updatePendingEntrySourceUrls(entryId) {
      if (!entryId) return;
      const inputs = queryAll(`[data-source-url-input="${cssEscape(entryId)}"]`);
      const values = inputs.map((input) => input.value.trim()).filter(Boolean);
      entryDetailViewModel.setPendingSourceUrls(entryId, values);
    }

    async function commitPendingEntrySources(entryId, options = {}) {
      updatePendingEntrySourceUrls(entryId);
      const result = await entrySourceManager.commitPendingEntrySources(entryId, options);
      if (result?.ok) entryDetailViewModel.clearPendingSourceUrls(entryId);
      return result;
    }

    function ensureTrailingUrlInput(entryId) {
      updatePendingEntrySourceUrls(entryId);
      return entrySourceManager.ensureTrailingUrlInput(entryId);
    }

    return {
      buildEntrySourceRows,
      setEntrySourceTypeFilter,
      renderEntrySourceChips: (entry, options = {}) => entrySourceView.renderEntrySourceChips(entry, options),
      sourceReferenceCode: (entry, source, ref) => entrySourceView.sourceReferenceCode(entry, source, ref),
      entryReferenceCode: (entry) => entrySourceView.entryReferenceCode(entry),
      entryDetailModelDeps,
      updatePendingEntrySourceUrls,
      clearPendingEntrySourceUrls: (entryId) => entryDetailViewModel.clearPendingSourceUrls(entryId),
      commitPendingEntrySources,
      ensureTrailingUrlInput,
      ensureTrailingFileInput: (entryId) => entrySourceManager.ensureTrailingFileInput(entryId)
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEntrySourceActionsController = api;
})(typeof window !== "undefined" ? window : globalThis);
