(function initWikiUsCompanyDetailState(global) {
  const { Cache } = typeof require === "function" ? require("../../shared/cache-core.js") : global.WikiCacheCore;

  function create({ resources, companyDetailKey, getRenderState, getState, now }) {
    const details = new Cache({ name: "us-company-pages", maxSize: 6, ttlMs: 30_000, now });
    let detailRequest = null;
    let selectedCompanyId = "";
    let selectedCompanyDetail = null;
    let selectedCompanyLoading = false, selectedCompanyLoadingTitle = "";
    let selectedCompanyError = "";

    function cancelDetailRead() {
      detailRequest?.abort();
      detailRequest = null;
    }

    function beginDetailRead() {
      cancelDetailRead();
      detailRequest = new AbortController();
      return detailRequest.signal;
    }

    function beginCompanyDetail(companyId = "", options = {}) {
      resetSelection();
      selectedCompanyId = String(companyId || "").trim();
      if (options.force) details.delete(selectedCompanyId);
      let cached = details.get(selectedCompanyId) || null;
      if (cached?.entry?.updatedAt) {
        const live = getState()?.usCompanyEntries?.find((entry) => entry?.id === selectedCompanyId || entry?.companyId === selectedCompanyId);
        if (live?.updatedAt && live.updatedAt !== cached.entry.updatedAt) {
          details.delete(selectedCompanyId);
          cached = null;
        }
      }
      selectedCompanyDetail = cached;
      selectedCompanyLoadingTitle = String(options.loadingCompanyTitle || "").trim();
      selectedCompanyError = "";
      selectedCompanyLoading = Boolean(selectedCompanyId && !cached);
      if (selectedCompanyId) resources?.begin?.(companyDetailKey(selectedCompanyId), {
        page: cached,
        source: "us-company-detail"
      });
      if (cached) resources.resolve(companyDetailKey(selectedCompanyId), cached, {
        requestId: resources.get(companyDetailKey(selectedCompanyId)).requestId,
        source: "cache"
      });
      return getRenderState();
    }

    function applyCompanyDetail(payload = null) {
      cancelDetailRead();
      selectedCompanyDetail = payload && typeof payload === "object" ? payload : null;
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = "";
      if (payload?.company?.id) {
        selectedCompanyId = payload.company.id;
        details.set(selectedCompanyId, payload);
      }
      if (selectedCompanyId) resources?.resolve?.(companyDetailKey(selectedCompanyId), selectedCompanyDetail, {
        requestId: resources?.get?.(companyDetailKey(selectedCompanyId))?.requestId,
        source: "us-company-detail"
      });
      return getRenderState();
    }

    function failCompanyDetail(error) {
      cancelDetailRead();
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = error?.message || String(error || "US 公司详情加载失败");
      if (selectedCompanyId) resources?.reject?.(companyDetailKey(selectedCompanyId), error, {
        requestId: resources?.get?.(companyDetailKey(selectedCompanyId))?.requestId,
        source: "us-company-detail"
      });
      return getRenderState();
    }

    function resetSelection() {
      cancelDetailRead();
      if (selectedCompanyId) resources?.reset?.(companyDetailKey(selectedCompanyId));
      selectedCompanyId = "";
      selectedCompanyDetail = null;
      selectedCompanyLoading = false;
      selectedCompanyLoadingTitle = "";
      selectedCompanyError = "";
    }

    function clearCompanyDetail() {
      resetSelection();
      return getRenderState();
    }

    return {
      snapshot: () => ({
        selectedCompanyId,
        selectedCompanyDetail,
        selectedCompanyLoading,
        selectedCompanyLoadingTitle,
        selectedCompanyError
      }),
      invalidate: () => details.clear(),
      actions: {
        hasSelectedCompany: () => Boolean(selectedCompanyId),
        beginDetailRead,
        beginCompanyDetail,
        applyCompanyDetail,
        failCompanyDetail,
        clearCompanyDetail
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyDetailState = api;
})(typeof window !== "undefined" ? window : globalThis);
