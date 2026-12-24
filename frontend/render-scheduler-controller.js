(function () {
  function create(deps) {
    const {
      getDeferredAppRender,
      setDeferredAppRender,
      render
    } = deps;

    function shouldDeferAppRender() {
      if (!hasActiveDocumentSelection()) return false;
      const activeView = document.querySelector(".view.active");
      const selection = window.getSelection?.();
      if (!activeView || !selection?.rangeCount) return false;
      return activeView.contains(selection.anchorNode) || activeView.contains(selection.focusNode);
    }

    function hasActiveDocumentSelection() {
      const selection = window.getSelection?.();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
      return String(selection.toString() || "").trim().length > 0;
    }

    function flushDeferredAppRender() {
      if (!getDeferredAppRender()) return;
      if (shouldDeferAppRender()) return;
      setDeferredAppRender(false);
      render({ force: true });
    }

    return {
      shouldDeferAppRender,
      hasActiveDocumentSelection,
      flushDeferredAppRender
    };
  }

  window.WikiRenderSchedulerController = { create };
})();
