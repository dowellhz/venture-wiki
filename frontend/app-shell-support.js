(function initWikiAppShellSupport(global) {
  function createDelegates({ appViewModel, canAccessView, getCurrentView, setCurrentView, renderSchedulerController }) {
    return {
      normalizeRouteView: (view) => appViewModel.normalizeRouteView(view),
      enforceCurrentViewPermissions: () => { if (!canAccessView(getCurrentView())) setCurrentView("user"); },
      shouldDeferAppRender: () => renderSchedulerController.shouldDeferAppRender(),
      hasActiveDocumentSelection: () => renderSchedulerController.hasActiveDocumentSelection(),
      flushDeferredAppRender: () => renderSchedulerController.flushDeferredAppRender()
    };
  }
  const defaultShouldHydrateAuxiliaryForView = (view) => ["admin", "user", "feishu", "radar", "status"].includes(String(view || ""));
  function hasLoadedDetailContent(entry = {}) {
    if (!entry || entry.__compact) return false;
    if (String(entry.companyIntro || entry.personProfile?.profileText || entry.summary || "").trim()) return true;
    return Object.values(entry.sections || {}).some((value) => String(value || "").trim());
  }
  function isNextEntryNewer(nextEntry = {}, currentEntry = {}) {
    const nextUpdatedAt = Date.parse(nextEntry.updatedAt || "");
    const currentUpdatedAt = Date.parse(currentEntry.updatedAt || "");
    return Number.isFinite(nextUpdatedAt) && Number.isFinite(currentUpdatedAt) && nextUpdatedAt > currentUpdatedAt;
  }
  function shouldPreserveDetailedEntry(nextEntry = {}, currentEntry = {}) {
    if (!nextEntry?.id || !currentEntry?.id || !nextEntry.__compact || currentEntry.__compact) return false;
    return !isNextEntryNewer(nextEntry, currentEntry) && hasLoadedDetailContent(currentEntry);
  }
  function preserveSourcesForEntries(nextSources = [], currentSources = [], preservedEntries = []) {
    const sourceIds = new Set(preservedEntries.flatMap((entry) => Array.isArray(entry?.sourceIds) ? entry.sourceIds : []).filter(Boolean));
    if (!sourceIds.size) return nextSources;
    const merged = new Map((Array.isArray(nextSources) ? nextSources : []).map((source) => [source?.id, source]).filter(([id]) => id));
    for (const source of Array.isArray(currentSources) ? currentSources : []) {
      if (source?.id && sourceIds.has(source.id) && !merged.has(source.id)) merged.set(source.id, source);
    }
    return Array.from(merged.values());
  }
  function preserveLoadedEntryDetails(nextState = {}, currentState = {}) {
    if (!nextState || typeof nextState !== "object") return nextState || {};
    const nextEntries = Array.isArray(nextState.entries) ? nextState.entries : [];
    const currentEntries = Array.isArray(currentState?.entries) ? currentState.entries : [];
    if (!nextEntries.length || !currentEntries.length) return nextState;
    const currentById = new Map(currentEntries.map((entry) => [entry?.id, entry]).filter(([id]) => id));
    const preservedIds = new Set();
    const entries = nextEntries.map((entry) => {
      const current = currentById.get(entry?.id);
      if (!shouldPreserveDetailedEntry(entry, current)) return entry;
      preservedIds.add(entry.id);
      return current;
    });
    if (!preservedIds.size) return nextState;
    return {
      ...nextState, entries,
      sources: preserveSourcesForEntries(nextState.sources, currentState.sources, entries.filter((entry) => preservedIds.has(entry?.id)))
    };
  }
  const api = { createDelegates, defaultShouldHydrateAuxiliaryForView, preserveLoadedEntryDetails };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppShellSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
