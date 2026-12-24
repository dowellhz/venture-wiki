(function initWikiPersonApiClient(global) {
  function create({ apiClient = null } = {}) {
    async function createEnrichmentJob(entryId, payload = {}) {
      if (!apiClient) throw new Error("后端 API 未启用");
      const result = await apiClient.postJson(enrichmentJobsPath(entryId), payload);
      if (!result.ok) throw new Error(result.error || "人物补全失败");
      return result;
    }

    async function decideFact(entryId, factId, action, payload = {}) {
      if (!apiClient) throw new Error("后端 API 未启用");
      const result = await apiClient.postJson(factDecisionPath(entryId, factId, action), payload);
      if (!result.ok) throw new Error(result.error || "人物事实审核失败");
      return result;
    }

    function parseApiError(error = {}) {
      const raw = String(error?.message || error || "").trim();
      try {
        const parsed = JSON.parse(raw);
        return parsed.error || parsed.message || raw;
      } catch {
        return raw || "未知错误";
      }
    }

    return {
      createEnrichmentJob,
      decideFact,
      enrichmentJobsPath,
      factDecisionPath,
      parseApiError
    };
  }

  function enrichmentJobsPath(entryId) {
    return `/api/persons/${encodeURIComponent(entryId)}/enrichment-jobs`;
  }

  function factDecisionPath(entryId, factId, action) {
    return `/api/persons/${encodeURIComponent(entryId)}/facts/${encodeURIComponent(factId)}/${action}`;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonApiClient = api;
})(typeof window !== "undefined" ? window : globalThis);
