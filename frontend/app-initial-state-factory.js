(function initWikiAppInitialStateFactory(global) {
  function createUiState(state = {}) {
    return {
      currentView: "wiki",
      selectedEntryId: "",
      selectedDraftId: (state.drafts || [])[0]?.id || "",
      activeType: "公司",
      wikiDirectoryType: "公司",
      directoryLevel1: "",
      directoryLevel2: "",
      directoryLayout: "list",
      directoryPage: 1,
      companyDirectoryLevel1: "",
      companyDirectoryLevel2: "",
      companyDirectoryLayout: "list",
      companyDirectoryPage: 1,
      companyDirectoryStageFilters: new Set(),
      companyDirectoryCategoryFilters: new Set(),
      researchGraphFilter: null,
      jobSummary: null,
      jobSummaryUpdatedAt: "",
      activeEntrySourceType: "all"
    };
  }

  function createDefaultState(options = {}) {
    const {
      schemaVersion = "",
      companyTaxonomy = []
    } = options;
    return {
      schemaVersion,
      companyTaxonomy,
      entries: [],
      drafts: [],
      sources: [],
      pipeline: [],
      personDuplicateReviewQueue: [],
      personDuplicateReviewSummary: null
    };
  }

  const api = { createUiState, createDefaultState };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppInitialStateFactory = api;
})(typeof window !== "undefined" ? window : globalThis);
