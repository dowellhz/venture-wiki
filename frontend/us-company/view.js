(function initUsCompanyRadarView(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const categoryModel = global.WikiUsCompanyViewCategoryModel || (typeof require !== "undefined" ? require("./view-category-model.js") : {});
  const directoryModel = global.WikiUsCompanyViewDirectoryModel || (typeof require !== "undefined" ? require("./view-directory-model.js") : {});
  const candidateModel = global.WikiUsCompanyViewRadarCandidateModel || (typeof require !== "undefined" ? require("./view-radar-candidate-model.js") : {});
  const directoryRenderer = global.WikiUsCompanyViewDirectoryRenderer || (typeof require !== "undefined" ? require("./view-directory-renderer.js") : {});
  const radarRenderer = global.WikiUsCompanyViewRadarRenderer || (typeof require !== "undefined" ? require("./view-radar-renderer.js") : {});

  const api = {
    buildCandidateSearchText: candidateModel.buildCandidateSearchText,
    buildDirectoryMetrics: directoryModel.buildDirectoryMetrics,
    buildRadarCandidateMetrics: candidateModel.buildRadarCandidateMetrics,
    buildPaginationPages: directoryModel.buildPaginationPages,
    buildUsCompanyCategoryCards: categoryModel.buildUsCompanyCategoryCards,
    filterBySearch: candidateModel.filterBySearch,
    filterDirectoryCandidates: directoryModel.filterDirectoryCandidates,
    filterRadarCandidates: candidateModel.filterRadarCandidates,
    filterUsCompaniesByCategory: categoryModel.filterUsCompaniesByCategory,
    formatUsCompanyBasicInfoValue: shared.formatUsCompanyBasicInfoValue,
    formatUsCompanyListMeta: directoryRenderer.formatUsCompanyListMeta,
    paginateUsCompanies: directoryModel.paginateUsCompanies,
    readUsCompanyCategory: categoryModel.readUsCompanyCategory,
    readUsCompanyFundingStage: directoryModel.readUsCompanyFundingStage,
    renderUsCompanyCardDirectory: directoryRenderer.renderUsCompanyCardDirectory,
    renderUsCompanyCardPreviewList: directoryRenderer.renderUsCompanyCardPreviewList,
    renderUsCompanyDirectoryView: directoryRenderer.renderUsCompanyDirectoryView,
    renderUsCompanyListPage: directoryRenderer.renderUsCompanyListPage,
    renderUsCompanyRadarView: radarRenderer.renderUsCompanyRadarView
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarView = api;
})(typeof window !== "undefined" ? window : globalThis);
