(function initWikiAdminRenderController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      getCurrentView = () => "",
      adminViewModel,
      renderAdmin = () => {},
      schedule = (callback) => setTimeout(callback, 0)
    } = deps;

    const adminConfigContainerIds = [
      "crawlerConfig",
      "backgroundTaskConfig",
      "modelConfig",
      "connectorList",
      "companyTaxonomyConfig",
      "wikiLintPanel"
    ];

    function shouldDeferAdminConfigRender() {
      const currentView = getCurrentView();
      if (currentView !== "admin" && currentView !== "feishu") return false;
      return isAdminConfigFieldFocused();
    }

    function shouldPreserveRuntimeConfigDraft() {
      const currentView = getCurrentView();
      if (currentView !== "admin" && currentView !== "feishu") return false;
      return Boolean(adminViewModel?.isConfigDraftActive?.() || isAdminConfigFieldFocused());
    }

    function isAdminConfigFieldFocused() {
      const active = global.document?.activeElement;
      if (!isTextControl(active)) return false;
      return isInsideAdminConfigContainer(active);
    }

    function isInsideAdminConfigContainer(node) {
      if (!node) return false;
      return adminConfigContainerIds.some((id) => {
        const container = $("#" + id);
        return container && container.contains(node);
      });
    }

    function flushDeferredAdminConfigRender(event = null) {
      if (event?.relatedTarget && isInsideAdminConfigContainer(event.relatedTarget)) return;
      schedule(() => {
        if (!adminViewModel?.getDeferredAdminConfigRender?.() || shouldDeferAdminConfigRender()) return;
        renderAdmin();
      });
    }

    function shouldDeferUserManagementRender() {
      if (getCurrentView() !== "user") return false;
      const container = $("#userManagementConfig");
      const active = global.document?.activeElement;
      return Boolean(container && isTextControl(active) && container.contains(active));
    }

    function flushDeferredUserManagementRender(event = null) {
      const container = $("#userManagementConfig");
      if (container && event?.relatedTarget && container.contains(event.relatedTarget)) return;
      schedule(() => {
        if (!adminViewModel?.getDeferredUserManagementRender?.() || shouldDeferUserManagementRender()) return;
        renderAdmin();
      });
    }

    return {
      shouldDeferAdminConfigRender,
      shouldPreserveRuntimeConfigDraft,
      isAdminConfigFieldFocused,
      isInsideAdminConfigContainer,
      flushDeferredAdminConfigRender,
      shouldDeferUserManagementRender,
      flushDeferredUserManagementRender
    };
  }

  function isTextControl(node) {
    return Boolean(node && /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName || ""));
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAdminRenderController = api;
})(typeof window !== "undefined" ? window : globalThis);
