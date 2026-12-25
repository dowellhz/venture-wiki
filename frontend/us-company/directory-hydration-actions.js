(function initWikiUsCompanyDirectoryHydrationActions(global) {
  const pagination = typeof require === "function"
    ? require("../../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
  function createUsCompanyDirectoryHydrationActions({
    apiBase = "",
    apiClient = null,
    usCompanyRadarViewModel,
    getCurrentView = () => "",
    renderUsCompanyDirectoryPreservingDetailScroll = () => {}
  } = {}) {
    async function hydrateIfNeeded(renderState = usCompanyRadarViewModel?.getRenderState?.() || {}) {
      if (!apiBase || !apiClient || renderState.selectedCompanyId) return;
      const request = buildDirectoryRequest(renderState);
      if (!usCompanyRadarViewModel?.shouldHydrateDirectory?.({
        currentView: getCurrentView(),
        apiBase,
        resourceKey: request.key
      })) return;
      const signal = usCompanyRadarViewModel.beginDirectoryHydration?.(request.key);
      try {
        const payload = await apiClient.requestJson(request.path, { signal });
        if (signal?.aborted) return;
        usCompanyRadarViewModel.applyHydratedDirectory?.(payload, request.key);
      } catch (error) {
        if (signal?.aborted) return;
        usCompanyRadarViewModel.failDirectoryHydration?.(error, request.key);
      }
      if (getCurrentView() === "us") renderUsCompanyDirectoryPreservingDetailScroll();
    }

    return { hydrateIfNeeded };
  }

  function buildDirectoryRequest(renderState = {}) {
    const params = new URLSearchParams();
    const category = String(renderState.directoryCategory || "").trim();
    const layout = String(renderState.directoryLayout || "list");
    const page = Math.max(1, Number.parseInt(renderState.directoryPage, 10) || 1);
    const search = String(renderState.directorySearch || "").trim();
    const filter = String(renderState.directoryFilter || "all").trim();
    const shouldUseServerPage = layout === "list";
    params.set("page", shouldUseServerPage ? String(page) : "1");
    params.set("pageSize", String(shouldUseServerPage ? COMPANY_DIRECTORY_PAGE_SIZE : 5));
    if (category) params.set("category", category);
    if (search) params.set("q", search);
    if (filter && filter !== "all") params.set("filter", filter);
    const query = params.toString();
    return {
      key: `${layout}|${category}|${page}|${search}|${filter}|paged`,
      path: `/api/us-company/directory${query ? `?${query}` : ""}`
    };
  }

  const api = { buildDirectoryRequest, createUsCompanyDirectoryHydrationActions };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyDirectoryHydrationActions = api;
})(typeof window !== "undefined" ? window : globalThis);
