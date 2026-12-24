(function initWikiAppUiStateAccessors(global) {
  const UI_STATE_ACCESSOR_KEYS = [
    "currentView",
    "selectedEntryId",
    "selectedDraftId",
    "activeType",
    "wikiDirectoryType",
    "directoryLevel1",
    "directoryLevel2",
    "directoryLayout",
    "directoryPage",
    "companyDirectoryLevel1",
    "companyDirectoryLevel2",
    "companyDirectoryLayout",
    "companyDirectoryPage",
    "companyDirectoryStageFilters",
    "companyDirectoryCategoryFilters",
    "researchGraphFilter",
    "jobSummary",
    "jobSummaryUpdatedAt",
    "activeEntrySourceType"
  ];

  function installUiStateAccessors(viewModel, target = global) {
    UI_STATE_ACCESSOR_KEYS.forEach((key) => {
      Object.defineProperty(target, key, {
        configurable: true,
        get() {
          return viewModel.getUiState()[key];
        },
        set(value) {
          viewModel.patchUi({ [key]: value });
        }
      });
    });
  }

  const api = { UI_STATE_ACCESSOR_KEYS, installUiStateAccessors };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppUiStateAccessors = api;
})(typeof window !== "undefined" ? window : globalThis);
