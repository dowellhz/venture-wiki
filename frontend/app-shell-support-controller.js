(function initWikiAppShellSupportController(global) {
  const ADMIN_ONLY_VIEWS = new Set(["admin", "radar", "status", "us-radar"]);

  function create(deps = {}) {
    const {
      query = () => null,
      queryAll = () => [],
      apiBase = "",
      getCurrentView = () => "",
      authViewModel,
      isCurrentUserAdmin = () => false,
      hydrateAuthUsers = async () => {},
      renderAdmin = () => {}
    } = deps;

    function ensureAuthUsersForCurrentView() {
      const authState = authViewModel.getAuthState();
      if (getCurrentView() !== "user" || !isCurrentUserAdmin() || authViewModel.getAuthUsersHydrating() || authState.users?.length) return;
      hydrateAuthUsers().then(() => {
        if (getCurrentView() === "user") renderAdmin();
      });
    }

    function cleanupReviewUpdateLogPanel() {
      const updateLog = query("#updateLog");
      const panel = updateLog?.closest?.(".panel");
      if (panel) panel.remove();
    }

    function canAccessView(view) {
      if (ADMIN_ONLY_VIEWS.has(String(view || ""))) {
        return !apiBase || authViewModel.getAuthState().loading || isCurrentUserAdmin();
      }
      return true;
    }

    function renderNavigationPermissions() {
      const selector = Array.from(ADMIN_ONLY_VIEWS, (view) => `[data-view="${view}"]`).join(", ");
      const visible = isCurrentUserAdmin();
      queryAll(selector).forEach((button) => {
        button.hidden = !visible;
        button.setAttribute("aria-hidden", visible ? "false" : "true");
      });
    }

    return {
      ensureAuthUsersForCurrentView,
      cleanupReviewUpdateLogPanel,
      canAccessView,
      renderNavigationPermissions
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppShellSupportController = api;
})(typeof window !== "undefined" ? window : globalThis);
