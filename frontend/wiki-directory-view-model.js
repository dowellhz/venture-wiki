(function () {
  const jobStatusApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-job-status.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryJobStatus : null);
  const companyFilterApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-company-filter-model.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryCompanyFilterModel : null);
  const typeModelApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-type-model.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryTypeModel : null);
  const pageCacheApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-page-cache.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryPageCache : null);
  const companyModelApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-company-model.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryCompanyModel : null);
  const personModelApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-person-model.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryPersonModel : null);
  const companyPageApi = typeof module !== "undefined" && module.exports
    ? require("./wiki-directory-company-page-view-model.js")
    : (typeof window !== "undefined" ? window.WikiDirectoryCompanyPageViewModel : null);

  function create(deps = {}) {
    const {
      getState,
      getUiState,
      setUiState,
      getSearchQuery = () => "",
      templates = {},
      companyDirectoryModel,
      personDirectoryModel,
      isDirectoryDataLoading = () => false,
      getCompanyCurrentStage = () => "",
      getCompanyEntryLevel1Categories = () => ["未明确领域"]
    } = deps;
    let filteredCompanyEntriesCache = null;
    const { state, ui, displayState, displayEntries } = createDirectoryStateAccess({ getState, getUiState, personDirectoryModel });
    const { getCompanyDirectoryRouteState, getPersonDirectoryRouteState } = createDirectoryRouteAccess({ ui });
    const pageCache = pageCacheApi?.create?.();
    const companyFilterModel = companyFilterApi?.create?.({
      getUiState: ui,
      setUiState,
      getCompanyTaxonomy,
      getCompanyCurrentStage,
      getCompanyEntryLevel1Categories
    });
    const typeDirectoryModel = typeModelApi?.create?.({
      state,
      ui,
      displayEntries,
      getSearchQuery,
      templates,
      setUiState,
      jobStatusApi,
      paginateEntries: (items, currentPage, pageSize) => companyDirectoryModel.paginateEntries(items, currentPage, pageSize),
      hasDisplayableCompanyEntryContent,
      compareEntriesByIngestTime
    });
    const companyDirectoryViewModel = companyModelApi?.create?.({
      ui,
      displayEntries,
      getCompanyTaxonomy,
      getFilteredCompanyEntries,
      countCompaniesInLevel1,
      getCompanyCount: () => state().counts?.byType?.公司 ?? null,
      hasDisplayableCompanyEntryContent
    });
    const personDirectoryViewModel = personModelApi?.create?.({
      state,
      getCompanyTaxonomy,
      getFilteredPersonEntries,
      personDirectoryModel
    });
    const companyPageViewModel = companyPageApi?.create?.({
      ui,
      state,
      setUiState,
      pageCache,
      companyDirectoryModel,
      companyFilterModel,
      getCompanyDirectoryRouteState,
      getFilteredCompanyEntries
    }) || {};

    const getHomeDirectoryItems = () => typeDirectoryModel.getHomeDirectoryItems();
    const getTypeDirectoryRouteState = (type = "") => typeDirectoryModel.getTypeDirectoryRouteState(type);
    const getTypeDirectory = (type) => typeDirectoryModel.getTypeDirectory(type);
    const getResearchGraphFilter = (type = "") => typeDirectoryModel.getResearchGraphFilter(type);
    const getTypeActiveJobStatus = (type) => typeDirectoryModel.getTypeActiveJobStatus(type);
    const getTypeActiveJobStatuses = (type) => typeDirectoryModel.getTypeActiveJobStatuses(type);
    function getCompanyTaxonomy() {
      if (!companyDirectoryModel?.getCompanyTaxonomy) return [];
      return companyDirectoryModel.getCompanyTaxonomy(displayState());
    }
    function getFilteredPersonEntries(options = {}) {
      if (!personDirectoryModel?.getPersonEntries) return getTypeDirectory("人物").entries;
      return personDirectoryModel.getPersonEntries({
        state: state(),
        query: getSearchQuery(),
        level1: options.level1 || "",
        level2: options.level2 || ""
      });
    }

    function getFilteredCompanyEntries(options = {}) {
      if (!companyDirectoryModel?.getFilteredCompanyEntries) return [];
      const currentState = state();
      const currentEntries = Array.isArray(currentState.entries) ? currentState.entries : [];
      const query = getSearchQuery();
      const level1 = options.level1 || "";
      const level2 = options.level2 || "";
      const cache = filteredCompanyEntriesCache;
      if (
        cache
        && cache.entriesRef === currentEntries
        && cache.entriesLength === currentEntries.length
        && cache.taxonomyRef === currentState.companyTaxonomy
        && cache.query === query
        && cache.level1 === level1
        && cache.level2 === level2
      ) {
        return cache.result;
      }
      const result = companyDirectoryModel.getFilteredCompanyEntries({
        state: currentState,
        query,
        level1,
        level2
      });
      filteredCompanyEntriesCache = {
        entriesRef: currentEntries,
        entriesLength: currentEntries.length,
        taxonomyRef: currentState.companyTaxonomy,
        query,
        level1,
        level2,
        result
      };
      companyFilterModel?.invalidateListFilterCache?.();
      return result;
    }

    function getCompanyLevel1Directory() {
      return companyDirectoryViewModel.getCompanyLevel1Directory();
    }

    function getCompanyCardCategories() {
      return companyDirectoryViewModel.getCompanyCardCategories();
    }

    function getCompanyCardPreviewEntries(limit = 5) {
      return companyDirectoryViewModel.getCompanyCardPreviewEntries(limit);
    }

    function getPersonLevel1Directory() {
      return personDirectoryViewModel.getPersonLevel1Directory();
    }

    function getPersonLevel2Directory(level1) {
      return personDirectoryViewModel.getPersonLevel2Directory(level1);
    }

    function getPersonEntryDirectory(level1, level2) {
      return personDirectoryViewModel.getPersonEntryDirectory(level1, level2);
    }

    function countPersonsInLevel2(level1, level2) {
      return personDirectoryViewModel.countPersonsInLevel2(level1, level2);
    }

    function paginateTypeEntries(items, options = {}) {
      return typeDirectoryModel.paginateTypeEntries(items, options);
    }

    function getRemoteTypePage(type = "", options = {}) {
      const route = options.route && typeof options.route === "object"
        ? options.route
        : getTypeDirectoryRouteState(type);
      return pageCache?.getRemoteTypePage?.(type, route, options.pageSize) || null;
    }

    function getCompanyLevel2Directory(level1) {
      return companyDirectoryViewModel.getCompanyLevel2Directory(level1);
    }

    function getCompanyEntryDirectory(level1, level2) {
      return companyDirectoryViewModel.getCompanyEntryDirectory(level1, level2);
    }

    function setRemoteTypePage(type = "", route = {}, page = null) {
      pageCache?.setRemoteTypePage?.(type, route, page);
    }

    function invalidateCompanyDirectoryCache() {
      filteredCompanyEntriesCache = null;
      companyFilterModel?.invalidateListFilterCache?.();
      pageCache?.invalidate?.();
    }

    function countCompaniesInLevel1(level1) {
      return companyPageViewModel.countCompaniesInLevel1?.(level1) || 0;
    }

    function countCompaniesInLevel2(level1, level2) {
      return companyPageViewModel.countCompaniesInLevel2?.(level1, level2) || 0;
    }

    function hasDisplayableCompanyEntryContent(entry) {
      return typeof companyDirectoryModel?.hasDisplayableCompanyEntryContent === "function"
        ? companyDirectoryModel.hasDisplayableCompanyEntryContent(entry)
        : true;
    }

    function compareEntriesByIngestTime(a, b) {
      if (companyDirectoryModel?.compareEntriesByIngestTime) return companyDirectoryModel.compareEntriesByIngestTime(a, b);
      return String(a?.title || "").localeCompare(String(b?.title || ""), "zh-Hans-CN");
    }

    return {
      getHomeDirectoryItems,
      getResearchGraphFilter,
      getCompanyDirectoryRouteState,
      getPersonDirectoryRouteState,
      getDirectoryDataLoading: () => Boolean(isDirectoryDataLoading?.()),
      getTypeDirectoryRouteState,
      getTypeDirectory,
      getTypeActiveJobStatus, getTypeActiveJobStatuses,
      getCompanyTaxonomy,
      getFilteredCompanyEntries,
      invalidateCompanyDirectoryCache,
      getFilteredPersonEntries,
      getCompanyLevel1Directory,
      getCompanyCardCategories,
      getCompanyCardPreviewEntries,
      getPersonLevel1Directory,
      getPersonLevel2Directory,
      getPersonEntryDirectory,
      countPersonsInLevel2,
      ...companyPageViewModel,
      paginateTypeEntries,
      getCompanyLevel2Directory,
      getCompanyEntryDirectory,
      getRemoteTypePage,
      setRemoteTypePage,
      countCompaniesInLevel1,
      countCompaniesInLevel2,
      hasDisplayableCompanyEntryContent,
      compareEntriesByIngestTime
    };
  }

  function createDirectoryStateAccess({ getState, getUiState, personDirectoryModel }) {
    const readObject = (read) => {
      const value = typeof read === "function" ? read() : {};
      return value && typeof value === "object" ? value : {};
    };
    const state = () => readObject(getState);
    const ui = () => readObject(getUiState);
    const displayState = () => personDirectoryModel?.withSeededPersonEntries?.(state()) || state();
    return {
      state,
      ui,
      displayState,
      displayEntries: () => {
        const current = displayState();
        return Array.isArray(current.entries) ? current.entries : [];
      }
    };
  }

  function createDirectoryRouteAccess({ ui }) {
    function getCompanyDirectoryRouteState() {
      const currentUi = ui();
      return {
        level1: currentUi.directoryLevel1 ?? currentUi.companyDirectoryLevel1 ?? "",
        level2: currentUi.directoryLevel2 ?? currentUi.companyDirectoryLevel2 ?? "",
        layout: currentUi.directoryLayout ?? currentUi.companyDirectoryLayout ?? "list",
        page: currentUi.directoryPage ?? currentUi.companyDirectoryPage ?? 1,
        stageFilters: normalizeFilterSet(currentUi.companyDirectoryStageFilters),
        categoryFilters: normalizeFilterSet(currentUi.companyDirectoryCategoryFilters)
      };
    }
    function getPersonDirectoryRouteState() {
      const currentUi = ui();
      return {
        level1: currentUi.directoryLevel1 ?? currentUi.companyDirectoryLevel1 ?? "",
        level2: currentUi.directoryLevel2 ?? currentUi.companyDirectoryLevel2 ?? "",
        page: currentUi.directoryPage ?? currentUi.companyDirectoryPage ?? 1
      };
    }
    return { getCompanyDirectoryRouteState, getPersonDirectoryRouteState };
  }
  function normalizeFilterSet(value) {
    return Array.from(value instanceof Set ? value : []).map((item) => String(item || "").trim()).filter(Boolean).sort();
  }
  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryViewModel = api;
})();
