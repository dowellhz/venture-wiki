(function initWikiCompanyDirectoryPageController(global) {
  const dataServiceFactory = typeof require === "function"
    ? require("./company-directory-page-data-service.js")
    : global.WikiCompanyDirectoryPageDataService;
  const routeServiceFactory = typeof require === "function"
    ? require("./company-directory-route-service.js")
    : global.WikiCompanyDirectoryRouteService;
  const pageStateApi = typeof require === "function"
    ? require("./directory-page-state.js")
    : global.WikiDirectoryPageState;
  const { createDirectoryPageState, createDirectoryRouteKey } = pageStateApi || {};
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE, getDirectoryPageSize } = pagination;
  const support = typeof require === "function"
    ? require("./company-directory-page-controller-support.js")
    : global.WikiCompanyDirectoryPageControllerSupport;
  const routeActionFactory = typeof require === "function"
    ? require("./company-directory-page-route-actions.js")
    : global.WikiCompanyDirectoryPageRouteActions;

  function create(deps = {}) {
    const {
      $ = () => null,
      documentRef = global.document,
      wikiDirectoryViewModel,
      wikiDirectoryView,
      wikiDirectoryClient = null,
      syncUrlState = () => {},
      renderWikiRoute = () => {},
      renderGlobalSearchMain = () => "",
      renderTypeDirectory = () => "",
      renderWikiHomeDirectory = () => "",
      getCurrentView = () => "",
      getSelectedEntryId = () => "",
      getWikiDirectoryType = () => "",
      hasSubmittedSearch = () => false,
      logger = { warn: () => {} },
      companyDirectoryPageView = global.WikiCompanyDirectoryPageView?.create?.({
        query: $,
        documentRef,
        wikiDirectoryView
      })
    } = deps;
    const companyDirectoryPageDataService = deps.companyDirectoryPageDataService || dataServiceFactory?.create?.({
      wikiDirectoryViewModel,
      wikiDirectoryClient
    });
    const companyDirectoryRouteService = deps.companyDirectoryRouteService || routeServiceFactory?.create?.({
      wikiDirectoryViewModel,
      getWikiDirectoryType,
      createDirectoryRouteKey
    });
    const {
      readCompanyPage, readCompanyPageState, readCachedCompanyPageState,
      readTypePageState, readCachedTypePageState, safeReadCompanyPageState, safeReadTypePageState
    } = support.createReaders({
      dataService: companyDirectoryPageDataService,
      routeService: companyDirectoryRouteService,
      getWikiDirectoryType,
      logger,
      createDirectoryPageState
    });

    const renderHelpers = support.createRenderHelpers({
      $,
      companyDirectoryPageView,
      syncUrlState,
      getCurrentView,
      getSelectedEntryId,
      renderWikiRoute,
      hasSubmittedSearch,
      renderGlobalSearchMain,
      getWikiDirectoryType,
      renderTypeDirectory,
      renderWikiHomeDirectory,
      companyDirectoryPageDataService,
      readCachedCompanyPageState,
      readCachedTypePageState,
      getDirectoryPageSize,
      companyDirectoryPageSize: COMPANY_DIRECTORY_PAGE_SIZE,
      logger
    });
    const routeActions = routeActionFactory.create({
      companyDirectoryPageDataService,
      companyDirectoryRouteService,
      companyDirectoryPageView,
      getCurrentView,
      getSelectedEntryId,
      getWikiDirectoryType,
      hasSubmittedSearch,
      syncUrlState,
      renderTypeDirectory,
      readCachedCompanyPageState,
      readCachedTypePageState,
      safeReadCompanyPageState,
      safeReadTypePageState,
      getDirectoryPageSize,
      companyDirectoryPageSize: COMPANY_DIRECTORY_PAGE_SIZE,
      logger,
      helpers: renderHelpers
    });

    return {
      renderDirectoryRoute: renderHelpers.renderDirectoryRoute,
      renderDirectoryPageRoute: routeActions.renderDirectoryPageRoute,
      renderCompanyPageRoute: routeActions.renderCompanyPageRoute,
      renderTypePageRoute: routeActions.renderTypePageRoute,
      readCompanyPage,
      readCompanyPageState,
      readCachedCompanyPageState,
      readTypePageState,
      readCachedTypePageState,
      normalizeCompanyPage: (...args) => companyDirectoryPageDataService?.normalizeCompanyPage?.(...args),
      normalizeTypePage: (...args) => companyDirectoryPageDataService?.normalizeTypePage?.(...args),
      normalizeCompanyEntry: (...args) => companyDirectoryPageDataService?.normalizeCompanyEntry?.(...args),
      renderCompanyPageLoadError: renderHelpers.renderCompanyPageLoadError,
      renderCompanyPageFragment: renderHelpers.renderCompanyPageFragment,
      renderListPageFragment: renderHelpers.renderListPageFragment,
      isGenericTypeListRoute: () => companyDirectoryRouteService?.isGenericTypeListRoute?.() || false,
      isCompanyListRoute: () => companyDirectoryRouteService?.isCompanyListRoute?.() || false,
      needsCompanyListHydration: () => (
        renderHelpers.needsCompanyListHydration(companyDirectoryRouteService)
      ),
      getListPageTargets: renderHelpers.getListPageTargets
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryPageController = api;
})(typeof window !== "undefined" ? window : globalThis);
