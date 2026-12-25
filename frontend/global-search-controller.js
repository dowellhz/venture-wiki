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
    let activeRequest;

    function cancelSearch() {
      activeRequest?.abort();
      activeRequest = null;
    }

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
      cancelSearch();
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
      const request = new AbortController();
      activeRequest = request;
      const body = { query, limit: 20 };
      const preview = results => {
        if (request.signal.aborted || !results.length) return;
        searchState = { ...searchState, results, mode: "text" };
        if (getCurrentView() === "wiki") renderEntryDetail();
      };
      try {
        const payload = apiClient.request && typeof TextDecoderStream === "function"
          ? await requestSearch(apiClient, body, request.signal, preview)
          : await apiClient.postJson("/api/search", body);
        if (request.signal.aborted) return;
        if (payload.ok === false) throw new Error(payload.error || "搜索未完成");
        searchState = {
          query,
          pending: false,
          results: Array.isArray(payload.results) ? payload.results : [],
          mode: payload.mode || "",
          error: "",
          timer: null
        };
      } catch (error) {
        if (request.signal.aborted) return;
        searchState = { ...searchState, pending: false, error: "搜索失败：" + error.message };
      } finally {
        if (activeRequest === request) activeRequest = null;
      }
      renderGlobalSearchResults();
      if (getCurrentView() === "wiki") renderEntryDetail();
    }

    function renderSearchRoute() {
      if (getCurrentView() === "wiki") {
        renderEntryDetail();
        return;
      }
      renderApp();
    }

    function clearGlobalSearch() {
      cancelSearch();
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

  async function requestSearch(apiClient, body, signal, preview) {
    const response = await apiClient.request("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify(body),
      signal
    });
    // Older releases still reply with one JSON object during a rolling upgrade.
    if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return response.json();
    // Keep the browser's native body consumer for completion. Only the first line
    // of this bounded (preview + final, at most 20 results each) response needs streaming.
    const firstLine = response.clone().body.pipeThrough(new TextDecoderStream());
    const [text] = await Promise.all([response.text(), readPreview(firstLine, signal, preview)]);
    const lines = text.trimEnd();
    const final = JSON.parse(lines.slice(lines.lastIndexOf("\n") + 1));
    if (final.type !== "complete") throw new Error("搜索连接中断");
    return final.result;
  }

  async function readPreview(stream, signal, preview) {
    const reader = stream.getReader();
    let buffer = "";
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        const end = buffer.indexOf("\n");
        if (end < 0) continue;
        const event = JSON.parse(buffer.slice(0, end));
        if (event.type === "preview" && Array.isArray(event.results)) preview(event.results);
        return;
      }
    } finally {
      await reader.cancel();
    }
  }

  function createEmptySearchState() {
    return { query: "", pending: false, results: [], mode: "", error: "", timer: null };
  }

  global.WikiGlobalSearchController = { create };
})(window);
