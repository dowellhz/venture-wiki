(function initWikiAppAdminPageController(global) {
  function create(deps = {}) {
    const {
      query,
      apiBase = "",
      getCurrentView = () => "",
      getConnectors = () => [],
      getState = () => ({}),
      getCompanyTaxonomy = () => [],
      adminViewModel,
      authViewModel,
      appViewModel,
      adminRenderController,
      userManagementDraftController,
      isCurrentUserAdmin = () => false,
      hydrateWikiLintStatus = () => {},
      escapeHtml = (value) => String(value || ""),
      adminView = global.WikiAdminView
    } = deps;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function renderAdmin() {
      const currentView = getCurrentView();
      userManagementDraftController.captureUserManagementDraft();
      if (currentView === "admin" && !isCurrentUserAdmin()) {
        adminView.renderAdminView({
          $: query,
          auth: authViewModel.getAuthState(),
          activeView: "user",
          escapeHtml
        });
        userManagementDraftController.restoreUserManagementDraft();
        return;
      }
      if (adminRenderController.shouldDeferUserManagementRender()) {
        adminViewModel.setDeferredUserManagementRender(true);
        return;
      }
      if (adminRenderController.shouldDeferAdminConfigRender()) {
        adminViewModel.setDeferredAdminConfigRender(true);
        return;
      }
      adminViewModel.setDeferredUserManagementRender(false);
      adminViewModel.setDeferredAdminConfigRender(false);
      if (adminViewModel.shouldHydrateWikiLintStatus({ apiBase, currentView })) {
        hydrateWikiLintStatus();
      }
      const currentState = state();
      const serverInfo = adminViewModel.getServerInfo();
      adminView.renderAdminView({
        $: query,
        serverInfo,
        connectors: serverInfo?.connectors?.length ? serverInfo.connectors : getConnectors(),
        modelConfig: adminViewModel.getModelConfig(),
        runtimeConfig: adminViewModel.getRuntimeConfig(),
        feishuTestResult: adminViewModel.getFeishuTestResult(),
        modelTestResult: adminViewModel.getModelTestResult(),
        webSearchTestResult: adminViewModel.getWebSearchTestResult(),
        auditEvents: appViewModel.getAuditEvents(),
        lintFindings: currentState.lintFindings || [],
        lintExecutions: currentState.lintExecutions || [],
        lintRuns: currentState.lintRuns || [],
        lintConfig: currentState.lintConfig || {},
        lintHealth: currentState.lintHealth || {},
        factAudit: currentState.factAudit || null,
        remediation: currentState.remediation || null,
        lintPage: currentState.lintPage || null,
        taxonomy: getCompanyTaxonomy(),
        taxonomyEditorMessage: adminViewModel.getTaxonomyEditorMessage(),
        auth: authViewModel.getAuthState(),
        activeView: currentView,
        escapeHtml
      });
      userManagementDraftController.restoreUserManagementDraft();
    }

    return { renderAdmin };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppAdminPageController = api;
})(typeof window !== "undefined" ? window : globalThis);
