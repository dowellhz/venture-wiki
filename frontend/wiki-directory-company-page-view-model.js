(function initWikiDirectoryCompanyPageViewModel(global) {
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
  function create({
    ui = () => ({}),
    state = () => ({}),
    setUiState,
    pageCache,
    companyDirectoryModel,
    companyFilterModel,
    getCompanyDirectoryRouteState = () => ({}),
    getFilteredCompanyEntries = () => []
  } = {}) {
    function paginateCompanyEntries(items, options = {}) {
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE;
      const filtered = options.applyListFilters ? filterCompanyEntriesByListFilters(items) : items;
      const currentPage = ui().directoryPage ?? ui().companyDirectoryPage;
      const page = companyDirectoryModel.paginateEntries(filtered, currentPage, pageSize);
      if (page.currentPage !== currentPage && typeof setUiState === "function") {
        setUiState({ ...ui(), directoryPage: page.currentPage, companyDirectoryPage: page.currentPage });
      }
      return {
        ...page,
        pageSize,
        sourceEntries: items,
        filteredEntries: filtered
      };
    }

    function getCurrentCompanyPage(options = {}) {
      const currentUi = ui();
      const entries = getFilteredCompanyEntries({
        level1: currentUi.directoryLevel1 ?? currentUi.companyDirectoryLevel1 ?? "",
        level2: currentUi.directoryLevel2 ?? currentUi.companyDirectoryLevel2 ?? ""
      });
      return paginateCompanyEntries(entries, {
        pageSize: Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE,
        applyListFilters: options.applyListFilters !== false
      });
    }

    function getRemoteCompanyPage(options = {}) {
      const route = options.route && typeof options.route === "object"
        ? options.route
        : getCompanyDirectoryRouteState();
      return pageCache?.getRemoteCompanyPage?.(route, options.pageSize) || null;
    }

    function setRemoteCompanyPage(route = {}, page = null) {
      pageCache?.setRemoteCompanyPage?.(route, page);
    }

    function getCompanyStageFilterOptions(items) {
      return companyFilterModel?.getCompanyStageFilterOptions?.(items) || [];
    }

    function groupCompanyStageFilterOptions(stages) {
      return companyFilterModel?.groupCompanyStageFilterOptions?.(stages) || [{ key: "all", label: "阶段", stages }];
    }

    function getCompanyCategoryFilterOptions(items) {
      return companyFilterModel?.getCompanyCategoryFilterOptions?.(items) || [];
    }

    function getCompanyListFilterState() {
      return companyFilterModel?.getCompanyListFilterState?.() || {
        stageFilters: new Set(),
        categoryFilters: new Set(),
        allStagesActive: true,
        allCategoriesActive: true
      };
    }

    function hasActiveCompanyListFilters() {
      return Boolean(companyFilterModel?.hasActiveCompanyListFilters?.());
    }

    function setCompanyStageFilter(stage, checked) {
      return Boolean(companyFilterModel?.setCompanyStageFilter?.(stage, checked));
    }

    function setCompanyCategoryFilter(category, checked) {
      return Boolean(companyFilterModel?.setCompanyCategoryFilter?.(category, checked));
    }

    function setCompanyDirectoryPage(page) {
      if (typeof setUiState !== "function") return;
      const nextPage = Math.max(1, Number.parseInt(page, 10) || 1);
      setUiState({
        ...ui(),
        directoryPage: nextPage,
        companyDirectoryPage: nextPage
      });
    }

    function filterCompanyEntriesByListFilters(items) {
      return companyFilterModel?.filterCompanyEntriesByListFilters?.(items) || [];
    }

    function countCompaniesInLevel1(level1) {
      return companyDirectoryModel?.countCompaniesInLevel1?.(state(), level1) || 0;
    }

    function countCompaniesInLevel2(level1, level2) {
      return companyDirectoryModel?.countCompaniesInLevel2?.(state(), level1, level2) || 0;
    }

    return {
      paginateCompanyEntries,
      getCurrentCompanyPage,
      getRemoteCompanyPage,
      setRemoteCompanyPage,
      getCompanyStageFilterOptions,
      groupCompanyStageFilterOptions,
      getCompanyCategoryFilterOptions,
      getCompanyListFilterState,
      hasActiveCompanyListFilters,
      setCompanyStageFilter,
      setCompanyCategoryFilter,
      setCompanyDirectoryPage,
      filterCompanyEntriesByListFilters,
      countCompaniesInLevel1,
      countCompaniesInLevel2
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryCompanyPageViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
