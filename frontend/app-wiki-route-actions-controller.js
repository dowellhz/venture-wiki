(function initWikiAppWikiRouteActionsController(global) {
  function create(deps = {}) {
    const {
      appRouteController,
      companyDirectoryPageController,
      wikiDirectoryViewModel,
      getCurrentView = () => "",
      getSelectedEntryId = () => "",
      getWikiDirectoryType = () => "",
      syncUrlState = () => {},
      switchView = () => {},
      render = () => {},
      renderTypeFilters = () => {},
      renderEntryDetail = () => {},
      sendClientLog = () => {},
      requestAnimationFrameRef = global.requestAnimationFrame,
      setTimeoutRef = global.setTimeout?.bind(global) || ((run) => run())
    } = deps;

    function renderWikiEntryRoute(options = {}) {
      syncUrlState();
      if (getCurrentView() !== "wiki") {
        switchView("wiki");
        render();
        return;
      }
      renderTypeFilters();
      renderEntryDetail(options);
    }

    function renderWikiDirectoryRoute() {
      renderTypeFilters();
      return companyDirectoryPageController.renderDirectoryRoute();
    }

    function renderWikiDirectoryPageRoute() {
      renderTypeFilters();
      return companyDirectoryPageController.renderDirectoryPageRoute();
    }

    function renderCompanyDirectoryPageRoute() {
      renderTypeFilters();
      return companyDirectoryPageController.renderCompanyPageRoute();
    }

    function fillCompanyListRoute() {
      const schedule = requestAnimationFrameRef || ((run) => setTimeoutRef(run, 0));
      schedule(fillCompanyListRouteNow);
    }

    function fillCompanyListRouteNow() {
      if (getCurrentView() !== "wiki" || getSelectedEntryId() || getWikiDirectoryType() !== "公司") return;
      const route = wikiDirectoryViewModel.getCompanyDirectoryRouteState?.() || {};
      if (route.layout !== "list" && !route.level1 && !route.level2) return;
      if (companyDirectoryPageController?.needsCompanyListHydration && !companyDirectoryPageController.needsCompanyListHydration()) return;
      sendClientLog("company-list-fill", { page: route.page || 1, level1: route.level1 || "", level2: route.level2 || "" });
      companyDirectoryPageController?.renderCompanyPageRoute?.().catch?.(() => {});
    }

    return {
      renderWikiRoute: appRouteController.renderWikiRoute,
      renderWikiEntryRoute,
      renderWikiDirectoryRoute,
      renderWikiDirectoryPageRoute,
      renderCompanyDirectoryPageRoute,
      fillCompanyListRoute,
      fillCompanyListRouteNow
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppWikiRouteActionsController = api;
})(typeof window !== "undefined" ? window : globalThis);
