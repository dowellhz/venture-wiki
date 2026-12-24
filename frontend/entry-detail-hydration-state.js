(function () {
  function create(deps = {}) {
    const { hydrationResource = null } = deps;
    const pendingSourceUrls = new Map();
    const dirtySourceEntryIds = new Set();
    let deferredRender = false;

    const getEntryHydrationStatus = (entryId) => hydrationResource?.getStatus?.(entryId) || "";
    const setEntryHydrationStatus = (entryId, status) => hydrationResource?.setStatus?.(entryId, status) || "";
    const beginEntryHydration = (entryId) => hydrationResource?.begin?.(entryId) || null;
    const isCurrentEntryHydrationRequest = (entryId, requestId) => hydrationResource?.isCurrent?.(entryId, requestId) || false;
    const resolveEntryHydration = (entryId, payload, requestId = "") => hydrationResource?.resolve?.(entryId, payload, requestId) || null;
    const failEntryHydration = (entryId, error, requestId = "") => hydrationResource?.fail?.(entryId, error, requestId) || null;
    const getEntryHydrationResource = (entryId) => hydrationResource?.getResource?.(entryId) || { status: "idle", data: null, error: null };
    const getCachedEntryDetail = (entryId) => hydrationResource?.getCached?.(entryId) || null;
    const storeEntryDetailPayload = (entryId, payload) => hydrationResource?.store?.(entryId, payload) || null;

    function shouldHydrateEntryDetail(entry, loadedSourceIds = new Set(), apiAvailable = true) {
      if (!apiAvailable || !entry?.id) return false;
      const ids = Array.isArray(entry.sourceIds) ? entry.sourceIds.filter(Boolean) : [];
      const sourceIds = loadedSourceIds instanceof Set ? loadedSourceIds : new Set(loadedSourceIds || []);
      const cached = getCachedEntryDetail(entry.id);
      if (cached && isCachedEntryOlderThanCurrent(cached.entry, entry)) return true;
      if (cached) return false;
      if (needsExternalCompanyIntroHydration(entry)) return true;
      return Boolean(entry.__compact) || ids.some((sourceId) => !sourceIds.has(sourceId));
    }

    function needsExternalCompanyIntroHydration(entry = {}) {
      if (!["行业", "速递"].includes(entry.type) || entry.renderMode !== "markdown") return false;
      const ref = String(entry.companyIntroRef || "").trim();
      if (!ref) return false;
      if (entry.companyIntroHydrated) return false;
      const intro = String(entry.companyIntro || "");
      const expectedBytes = Number(entry.companyIntroBytes || 0);
      if (!intro.trim()) return true;
      if (!expectedBytes) return false;
      return bufferlessByteLength(intro) < expectedBytes;
    }

    function bufferlessByteLength(value = "") {
      return new TextEncoder().encode(String(value || "")).length;
    }

    function isCachedEntryOlderThanCurrent(cachedEntry = {}, currentEntry = {}) {
      const cachedAt = Date.parse(cachedEntry?.updatedAt || "");
      const currentAt = Date.parse(currentEntry?.updatedAt || "");
      if (!Number.isFinite(cachedAt) || !Number.isFinite(currentAt)) return false;
      return cachedAt < currentAt;
    }

    function getPendingSourceUrls(entryId) {
      return pendingSourceUrls.get(String(entryId || "").trim()) || [];
    }

    function setPendingSourceUrls(entryId, urls = []) {
      const id = String(entryId || "").trim();
      if (!id) return [];
      const values = Array.from(new Set((Array.isArray(urls) ? urls : [])
        .map((url) => String(url || "").trim())
        .filter(Boolean)));
      if (values.length) pendingSourceUrls.set(id, values);
      else pendingSourceUrls.delete(id);
      return getPendingSourceUrls(id);
    }

    function clearPendingSourceUrls(entryId) {
      const id = String(entryId || "").trim();
      if (id) pendingSourceUrls.delete(id);
    }

    function markSourceDirty(entryId) {
      const id = String(entryId || "").trim();
      if (id) dirtySourceEntryIds.add(id);
    }

    function clearSourceDirty(entryId) {
      const id = String(entryId || "").trim();
      if (id) dirtySourceEntryIds.delete(id);
    }

    function isSourceDirty(entryId) {
      return dirtySourceEntryIds.has(String(entryId || "").trim());
    }

    function getDeferredRender() {
      return deferredRender;
    }

    function setDeferredRender(value) {
      deferredRender = Boolean(value);
      return deferredRender;
    }

    return {
      beginEntryHydration,
      clearPendingSourceUrls,
      clearSourceDirty,
      failEntryHydration,
      getCachedEntryDetail,
      getDeferredRender,
      getEntryHydrationResource,
      getEntryHydrationStatus,
      getPendingSourceUrls,
      isCurrentEntryHydrationRequest,
      isSourceDirty,
      markSourceDirty,
      resolveEntryHydration,
      setDeferredRender,
      setEntryHydrationStatus,
      setPendingSourceUrls,
      shouldHydrateEntryDetail,
      storeEntryDetailPayload
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiEntryDetailHydrationState = api;
})();
