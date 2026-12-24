(function initWikiAdminViewModel(global) {
  function create(deps = {}) {
    const {
      getState = () => ({}),
      setState = () => {}
    } = deps;

    let wikiLintStatusHydrating = false;
    let wikiLintStatusHydrated = false;
    let serverInfo = null;
    let modelConfig = null;
    let runtimeConfig = null;
    let tokenUsage = null;
    let feishuTestResult = null;
    let taxonomyEditorMessage = "";
    let modelTestResult = { main: null, qa: null };
    let webSearchTestResult = null;
    let configDraftActive = false;
    let deferredUserManagementRender = false;
    let deferredAdminConfigRender = false;

    function currentState() {
      const value = typeof getState === "function" ? getState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function replaceState(nextState) {
      if (typeof setState === "function") setState(nextState || {});
    }

    function shouldHydrateWikiLintStatus({ apiBase = "", currentView = "" } = {}) {
      return Boolean(apiBase) && currentView === "admin" && !wikiLintStatusHydrated && !wikiLintStatusHydrating;
    }

    function beginWikiLintStatusHydration() {
      wikiLintStatusHydrating = true;
    }

    function applyWikiLintStatus(payload = {}, options = {}) {
      const state = currentState();
      replaceState({
        ...state,
        ...(options.replaceState ? (payload.state || payload) : {}),
        lintFindings: Array.isArray(payload.lintFindings) ? payload.lintFindings : (state.lintFindings || []),
        lintExecutions: Array.isArray(payload.lintExecutions) ? payload.lintExecutions : (state.lintExecutions || []),
        lintRuns: Array.isArray(payload.lintRuns) ? payload.lintRuns : (state.lintRuns || []),
        lintConfig: payload.lintConfig || state.lintConfig || {},
        lintHealth: payload.lintHealth || state.lintHealth || {},
        factAudit: Object.hasOwn(payload, "factAudit") ? payload.factAudit : (state.factAudit || null),
        remediation: Object.hasOwn(payload, "remediation") ? payload.remediation : (state.remediation || null),
        lintPage: payload.lintPage || state.lintPage || null
      });
      wikiLintStatusHydrated = true;
      wikiLintStatusHydrating = false;
    }

    function failWikiLintStatusHydration() {
      wikiLintStatusHydrated = true;
      wikiLintStatusHydrating = false;
    }

    function invalidateWikiLintStatus() {
      wikiLintStatusHydrated = false;
    }

    function getServerInfo() {
      return serverInfo;
    }

    function setServerInfo(value) {
      serverInfo = value || null;
      return serverInfo;
    }

    function getModelConfig() {
      return modelConfig;
    }

    function setModelConfig(value) {
      modelConfig = value || null;
      return modelConfig;
    }

    function getRuntimeConfig() {
      return runtimeConfig;
    }

    function setRuntimeConfig(value) {
      runtimeConfig = value || null;
      return runtimeConfig;
    }

    function getTokenUsage() {
      return tokenUsage;
    }

    function setTokenUsage(value) {
      tokenUsage = value || null;
      return tokenUsage;
    }

    function getFeishuTestResult() {
      return feishuTestResult;
    }

    function setFeishuTestResult(value) {
      feishuTestResult = value || null;
      return feishuTestResult;
    }

    function getTaxonomyEditorMessage() {
      return taxonomyEditorMessage;
    }

    function setTaxonomyEditorMessage(message = "") {
      taxonomyEditorMessage = String(message || "");
      return taxonomyEditorMessage;
    }

    function getModelTestResult() {
      return modelTestResult;
    }

    function setModelTestResult(value) {
      modelTestResult = value || null;
      return modelTestResult;
    }

    function getWebSearchTestResult() {
      return webSearchTestResult;
    }

    function setWebSearchTestResult(value) {
      webSearchTestResult = value || null;
      return webSearchTestResult;
    }

    function isConfigDraftActive() {
      return configDraftActive;
    }

    function setConfigDraftActive(value) {
      configDraftActive = Boolean(value);
      return configDraftActive;
    }

    function getDeferredUserManagementRender() {
      return deferredUserManagementRender;
    }

    function setDeferredUserManagementRender(value) {
      deferredUserManagementRender = Boolean(value);
      return deferredUserManagementRender;
    }

    function getDeferredAdminConfigRender() {
      return deferredAdminConfigRender;
    }

    function setDeferredAdminConfigRender(value) {
      deferredAdminConfigRender = Boolean(value);
      return deferredAdminConfigRender;
    }

    return {
      shouldHydrateWikiLintStatus,
      beginWikiLintStatusHydration,
      applyWikiLintStatus,
      failWikiLintStatusHydration,
      invalidateWikiLintStatus,
      getServerInfo,
      setServerInfo,
      getModelConfig,
      setModelConfig,
      getRuntimeConfig,
      setRuntimeConfig,
      getTokenUsage,
      setTokenUsage,
      getFeishuTestResult,
      setFeishuTestResult,
      getTaxonomyEditorMessage,
      setTaxonomyEditorMessage,
      getModelTestResult,
      setModelTestResult,
      getWebSearchTestResult,
      setWebSearchTestResult,
      isConfigDraftActive,
      setConfigDraftActive,
      getDeferredUserManagementRender,
      setDeferredUserManagementRender,
      getDeferredAdminConfigRender,
      setDeferredAdminConfigRender
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof global !== "undefined") global.WikiAdminViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
