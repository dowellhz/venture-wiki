(function initWikiDirectoryClient(global) {
  function create(deps = {}) {
    const { apiBase = "", apiClient = null } = deps;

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
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : 0;
      try {
        const payload = await apiClient.requestJson(`/api/wiki-directory/entries?${params.toString()}`, controller ? { signal: controller.signal } : {});
        return payload?.ok ? payload.page : null;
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
