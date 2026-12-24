(function initWikiAppIngestShellController(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      ingestViewModel,
      ingestSupportController,
      render = () => {},
      renderDrafts = () => {},
      switchView = () => {}
    } = deps;

    function setPendingStage(index, message) {
      ingestViewModel.setPendingStage(index, message);
      renderDrafts();
    }

    function failPending(message) {
      if (!ingestViewModel.failPending(message, ingestSupportController.sanitizeFailureMessage)) return;
      switchView("review");
      render();
    }

    function syncForms() {
      const templateInput = query("#industryResearchTemplateInput");
      if (templateInput && !templateInput.value) templateInput.value = "industry_overview";
    }

    function selectedIndustryResearchTemplate() {
      const value = query("#industryResearchTemplateInput")?.value || "industry_overview";
      return ingestViewModel.selectedIndustryResearchTemplate(value);
    }

    function industryResearchTemplateLabel(value = selectedIndustryResearchTemplate()) {
      return ingestViewModel.industryResearchTemplateLabel(value);
    }

    return {
      setPendingStage,
      failPending,
      cancelPending: () => ingestSupportController.cancelIngestPending(),
      rememberUploader: (name) => ingestSupportController.rememberUploader(name),
      syncForms,
      selectedIndustryResearchTemplate,
      industryResearchTemplateLabel
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppIngestShellController = api;
})(typeof window !== "undefined" ? window : globalThis);
