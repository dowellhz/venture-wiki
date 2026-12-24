(function initWikiEntryDetailHydrationResource(global) {
  const resourceApi = typeof require === "function"
    ? require("./async-resource-state.js")
    : global.WikiAsyncResourceState;
  const { createResourceStore, toLoadedStatus, STATUS } = resourceApi || {};

  function create(deps = {}) {
    const resources = createResourceStore?.({ nowIso: deps.nowIso }) || null;

    function getStatus(entryId) {
      return toLoadedStatus?.(getResource(entryId)) || "";
    }

    function setStatus(entryId, status) {
      const id = normalizeId(entryId);
      if (!id) return "";
      const nextStatus = String(status || "").trim();
      if (nextStatus === "loading") resources?.begin?.(id, { source: "entry-detail" });
      else if (nextStatus === "loaded") resources?.resolve?.(id, resources?.get?.(id)?.data || null, { source: "entry-detail" });
      else if (nextStatus === "error") resources?.reject?.(id, new Error("Entry detail hydration failed"), { source: "entry-detail" });
      else resources?.reset?.(id);
      return getStatus(id);
    }

    function begin(entryId) {
      const id = normalizeId(entryId);
      if (!id) return null;
      return resources?.begin?.(id, { source: "entry-detail" }) || getResource(id);
    }

    function isCurrent(entryId, requestId) {
      const id = normalizeId(entryId);
      return Boolean(id && requestId && resources?.isCurrent?.(id, requestId));
    }

    function resolve(entryId, payload, requestId = "") {
      const id = normalizeId(entryId || payload?.entry?.id);
      if (!id || !payload) return null;
      return resources?.resolve?.(id, payload, { source: "entry-detail", requestId }) || getResource(id);
    }

    function fail(entryId, error, requestId = "") {
      const id = normalizeId(entryId);
      if (!id) return null;
      return resources?.reject?.(id, error, { source: "entry-detail", requestId }) || getResource(id);
    }

    function getResource(entryId) {
      return resources?.get?.(normalizeId(entryId)) || { status: STATUS?.IDLE || "idle", data: null, error: null };
    }

    function getCached(entryId) {
      return getResource(entryId).data || null;
    }

    function store(entryId, payload) {
      const id = normalizeId(entryId || payload?.entry?.id);
      if (!id || !payload) return null;
      resolve(id, payload);
      return payload;
    }

    return { getStatus, setStatus, begin, isCurrent, resolve, fail, getResource, getCached, store };
  }

  function normalizeId(value = "") {
    return String(value || "").trim();
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailHydrationResource = api;
})(typeof window !== "undefined" ? window : globalThis);
