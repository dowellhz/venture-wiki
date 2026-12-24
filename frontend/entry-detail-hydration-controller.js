(function initWikiEntryDetailHydrationController(global) {
  function create(deps = {}) {
    const { apiBase = "", entryDetailViewModel = null, stateClient = null, getState = () => ({}), setState = () => {}, getCurrentView = () => "", getSelectedEntryId = () => "", renderEntryDetail = () => {}, logger = global.console, entryDetailRetryDelayMs = 4000 } = deps;
    const entryDetailRetryAfter = new Map();

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }
  function ensureEntryDetailHydrated(entry) {
    if (!apiBase || !entryDetailViewModel) return "idle";
    const loadedSourceIds = new Set((state().sources || []).map((source) => source?.id).filter(Boolean));
    if (!entryDetailViewModel.shouldHydrateEntryDetail(entry, loadedSourceIds, Boolean(apiBase))) return "loaded";
    const current = entryDetailViewModel.getEntryHydrationStatus(entry.id);
    if (current === "loading") return current;
    if (current === "error" && Date.now() < Number(entryDetailRetryAfter.get(entry.id) || 0)) return current;
    hydrateEntryDetail(entry.id);
    return "loading";
  }

  async function hydrateEntryDetail(entryId) {
    const id = String(entryId || "").trim();
    const current = entryDetailViewModel?.getEntryHydrationStatus?.(id);
    if (!id || current === "loading") return;
    const stateEntry = (state().entries || []).find((item) => item?.id === id);
    if (current === "loaded") {
      const cached = entryDetailViewModel.getCachedEntryDetail(id);
      if (cached && !entryDetailViewModel.shouldHydrateEntryDetail?.(stateEntry, new Set((state().sources || []).map((source) => source?.id).filter(Boolean)), Boolean(apiBase))) {
        mergeEntryDetailPayload(cached);
        return;
      }
    }
    const request = entryDetailViewModel.beginEntryHydration?.(id);
    const requestId = request?.requestId || "";
    if (!request) entryDetailViewModel.setEntryHydrationStatus(id, "loading");
    try {
      const payload = await stateClient.hydrateEntryDetail(id);
      if (!payload?.ok) throw new Error(payload?.error || "Entry detail load failed");
      if (requestId && !entryDetailViewModel.isCurrentEntryHydrationRequest?.(id, requestId)) return;
      entryDetailRetryAfter.delete(id);
      if (entryDetailViewModel.resolveEntryHydration) entryDetailViewModel.resolveEntryHydration(id, payload, requestId);
      else entryDetailViewModel.storeEntryDetailPayload(id, payload);
      mergeEntryDetailPayload(payload);
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
    } catch (error) {
      if (requestId && !entryDetailViewModel.isCurrentEntryHydrationRequest?.(id, requestId)) return;
      logger?.warn?.("条目详情来源加载失败", error);
      if (entryDetailViewModel.failEntryHydration) entryDetailViewModel.failEntryHydration(id, error, requestId);
      else entryDetailViewModel.setEntryHydrationStatus(id, "error");
      entryDetailRetryAfter.set(id, Date.now() + entryDetailRetryDelayMs);
      scheduleEntryDetailRetry(id);
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
    }
  }

  function scheduleEntryDetailRetry(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return;
    const setTimeoutFn = global.setTimeout || (typeof setTimeout === "function" ? setTimeout : null);
    if (typeof setTimeoutFn !== "function") return;
    setTimeoutFn(() => {
      if (getCurrentView() === "wiki" && getSelectedEntryId() === id) renderEntryDetail();
    }, entryDetailRetryDelayMs);
  }

  function restoreCachedEntryDetail(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return;
    const cached = entryDetailViewModel?.getCachedEntryDetail?.(id);
    if (!cached) return;
    const entry = (state().entries || []).find((item) => item?.id === id);
    if (!entry || entry.__compact || !String(entry.companyIntro || "").trim()) {
      mergeEntryDetailPayload(cached);
    }
  }

  function mergeEntryDetailPayload(payload = {}) {
    const current = state();
    let entries = current.entries || [];
    if (payload.entry?.id) {
      const entryIndex = entries.findIndex((item) => item?.id === payload.entry.id);
      entries = entryIndex >= 0
        ? entries.map((item, index) => index === entryIndex ? payload.entry : item)
        : [...entries, payload.entry];
    }
    const sourceById = new Map((current.sources || []).map((source) => [source?.id, source]).filter(([id]) => id));
    for (const source of payload.sources || []) {
      if (source?.id) sourceById.set(source.id, source);
    }
    setState({
      ...current,
      entries,
      sources: Array.from(sourceById.values())
    });
  }

    return { ensureEntryDetailHydrated, hydrateEntryDetail, mergeEntryDetailPayload, restoreCachedEntryDetail };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailHydrationController = api;
})(typeof window !== "undefined" ? window : globalThis);
