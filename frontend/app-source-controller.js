(function initWikiAppSourceController(global) {
  function create(deps = {}) {
    const {
      query,
      apiClient,
      getSources = () => [],
      escapeHtml = (value) => String(value || ""),
      formatRichText = (value) => String(value || ""),
      excerpt = (value) => String(value || ""),
      formatAuditTime = (value) => String(value || ""),
      formatDisplayTimestamp = (value) => String(value || ""),
      sourcesView = global.WikiSourcesView
    } = deps;

    function renderSources() {
      sourcesView.renderSourcesView({
        $: query,
        sources: getSources(),
        escapeHtml,
        formatRichText,
        excerpt,
        formatAuditTime,
        formatDisplayTimestamp
      });
    }

    async function openSourceArchive(sourceId, file, label) {
      const source = getSources().find((item) => item.id === sourceId);
      sourcesView.renderSourceArchiveDialogLoading({
        $: query,
        source,
        file,
        label,
        escapeHtml
      });
      try {
        const response = await apiClient.request(`/api/source-archive?sourceId=${encodeURIComponent(sourceId)}&file=${encodeURIComponent(file)}`);
        const text = await response.text();
        sourcesView.renderSourceArchiveDialogContent({
          $: query,
          file,
          text,
          contentType: response.headers.get("content-type") || "",
          formatRichText,
          escapeHtml
        });
      } catch (error) {
        sourcesView.renderSourceArchiveDialogError({ $: query, error, escapeHtml });
      }
    }

    return { renderSources, openSourceArchive };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppSourceController = api;
})(typeof window !== "undefined" ? window : globalThis);
