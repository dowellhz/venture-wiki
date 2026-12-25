(function initWikiDirectoryClient(global) {
  const { Cache } = typeof require === "function" ? require("../shared/cache-core.js") : global.WikiCacheCore;
  function create(deps = {}) {
    const { apiBase = "", apiClient = null, getSession = () => null } = deps;
    const pending = new Cache({ name: "directory-requests", maxSize: 32 });

    async function fetchEntries(options = {}) {
      if (!apiBase || !apiClient?.requestJson) return null;
      const params = new URLSearchParams();
      appendParam(params, "type", options.type);
      appendParam(params, "page", options.page);
      appendParam(params, "pageSize", options.pageSize);
      appendParam(params, "level1", options.level1);
      appendParam(params, "level2", options.level2);
      appendParam(params, "stage", options.stageFilters);
      appendParam(params, "category", options.categoryFilters);
      appendParam(params, "graphNodeType", options.graphNodeType);
      appendParam(params, "graphKey", options.graphKey);
      appendParam(params, "graphLabel", options.graphLabel);
      appendParam(params, "contentType", options.contentType);
      const timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 20000;
      const path = "/api/wiki-directory/entries?" + params.toString();
      const key = timeoutMs + ":" + path;
      const session = getSession();
      const existing = pending.get(key);
      if (existing && existing.session === session) return existing.promise;
      const promise = readPage(path, timeoutMs, session);
      pending.set(key, { promise, session });
      try {
        return await promise;
      } finally {
        if (pending.get(key)?.promise === promise) pending.delete(key);
      }
    }

    async function readPage(path, timeoutMs, session) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : 0;
      try {
        const payload = await apiClient.requestJson(path, controller ? { signal: controller.signal } : {});
        return session === getSession() && payload?.ok ? payload.page : null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    function appendParam(params, key, value) {
      if (value === undefined || value === null || value === "") return;
      if (Array.isArray(value)) {
        value.filter((item) => item !== undefined && item !== null && item !== "").forEach((item) => params.append(key, String(item)));
        return;
      }
      params.set(key, String(value));
    }

    return { fetchEntries };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryClient = api;
})(typeof window !== "undefined" ? window : globalThis);
