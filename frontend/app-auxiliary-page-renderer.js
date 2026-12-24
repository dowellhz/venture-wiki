(function initWikiAppAuxiliaryPageRenderer(global) {
  function create(deps = {}) {
    const {
      query,
      getState = () => ({}),
      qaViewModel,
      formatRichText = (value) => String(value || ""),
      escapeHtml = (value) => String(value || ""),
      formatDisplayTimestamp = (value) => String(value || ""),
      qaView = global.WikiQaView,
      pipelineView = global.WikiPipelineView
    } = deps;

    function renderQa() {
      const qaRenderState = qaViewModel.getRenderState();
      qaView.renderQaView({
        $: query,
        qaResult: qaRenderState.qaResult,
        qaMessages: qaRenderState.qaMessages,
        formatRichText,
        escapeHtml
      });
    }

    function renderPipeline() {
      const state = getState() || {};
      pipelineView.renderPipelineView({
        $: query,
        pipeline: state.pipeline,
        escapeHtml,
        formatDisplayTimestamp
      });
    }

    return { renderQa, renderPipeline };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppAuxiliaryPageRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
