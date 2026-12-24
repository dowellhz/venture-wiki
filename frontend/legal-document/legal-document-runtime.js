(function initWikiLegalDocumentRuntime(global) {
  function createController(ctx = {}) {
    const client = global.WikiLegalDocumentClient.create({ apiClient: ctx.apiClient });
    const viewModel = global.WikiLegalDocumentViewModel.create();
    const view = global.WikiLegalDocumentView.create({
      query: ctx.query,
      escapeHtml: ctx.formatters.escapeHtml
    });
    return global.WikiLegalDocumentController.create({
      client,
      viewModel,
      view,
      getCurrentView: ctx.getCurrentView
    });
  }

  const api = { createController };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentRuntime = api;
})(typeof window !== "undefined" ? window : globalThis);
