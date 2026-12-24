(function initWikiGlobalSearchController(global) {
  function create({
    $,
    apiClient,
    escapeHtml,
    getCurrentView,
    switchView,
    selectSearchRoute = null,
    syncUrlState = null,
    renderApp,
    renderEntryDetail,
    globalSearchView = global.WikiGlobalSearchView
  }) {
    let searchState = createEmptySearchState();

    function getState() {
      return searchState;
    }

    function renderGlobalSearchResults() {
      const container = $("#globalSearchResults");
      const input = $("#globalSearch");
      if (!container || !input) return;
      globalSearchView?.clearGlobalSearchResults?.(container);
    }

    function handleGlobalSearchInput() {
      renderGlobalSearchResults();
    }

    function submitGlobalSearch() {
      const query = $("#globalSearch")?.value.trim() || "";
      clearTimeout(searchState.timer);
      if (query.length < 2) {
        searchState = createEmptySearchState();
        renderGlobalSearchResults();
        renderSearchRoute();
        return;
      }
      if (getCurrentView() !== "wiki") switchView("wiki");
      if (typeof selectSearchRoute === "function") selectSearchRoute();
      if (typeof syncUrlState === "function") syncUrlState({ replace: true });
      searchState = { query, pending: true, results: [], mode: "", error: "", timer: null };
      renderGlobalSearchResults();
      renderSearchRoute();
      runGlobalSearch(query);
    }

    async function runGlobalSearch(query) {
      try {
        const payload = await apiClient.postJson("/api/search", { query, limit: 20 });
        if (searchState.query !== query) return;
        searchState = {
          query,
          pending: false,
          results: Array.isArray(payload.results) ? payload.results : [],
          mode: payload.mode || "",
          error: "",
          timer: null
        };
      } catch (error) {
        if (searchState.query !== query) return;
        searchState = { query, pending: false, results: [], mode: "", error: `搜索失败：${error.message}`, timer: null };
      }
      renderGlobalSearchResults();
      renderEntryDetail();
    }

    function renderSearchRoute() {
      if (getCurrentView() === "wiki") {
        renderEntryDetail();
        return;
      }
      renderApp();
    }

    function clearGlobalSearch() {
      const input = $("#globalSearch");
      if (input) input.value = "";
      clearTimeout(searchState.timer);
      searchState = createEmptySearchState();
      renderGlobalSearchResults();
    }

    function renderGlobalSearchMain() {
      const query = searchState.query || "";
      return global.WikiGlobalSearchView.renderGlobalSearchMain({ query, searchState, escapeHtml });
    }

    function getSubmittedQuery() {
      return searchState.query || "";
    }

    function hasSubmittedSearch() {
      return getSubmittedQuery().length >= 2;
    }

    return {
      getState,
      renderGlobalSearchResults,
      handleGlobalSearchInput,
      submitGlobalSearch,
      clearGlobalSearch,
      renderGlobalSearchMain,
      renderSearchRoute,
      getSubmittedQuery,
      hasSubmittedSearch
    };
  }

  function createEmptySearchState() {
    return { query: "", pending: false, results: [], mode: "", error: "", timer: null };
  }

  global.WikiGlobalSearchController = { create };
})(window);
