"use strict";

const { create } = require("../../frontend/app-route-controller.js");

function createAppViewModel(ui) {
  return {
    getUiState: () => ui,
    patchUi: (patch) => { ui = { ...ui, ...patch }; },
    selectDraftRoute: (draftId) => { ui = { ...ui, selectedDraftId: draftId }; },
    selectWikiHomeRoute: () => { ui = { ...ui, selectedEntryId: "", wikiDirectoryType: "", activeType: "全部", companyDirectoryLevel1: "", companyDirectoryLevel2: "" }; },
    selectEntryRoute: (entryId) => { ui = { ...ui, selectedEntryId: entryId, wikiDirectoryType: "公司", activeType: "公司", companyDirectoryLevel1: "", companyDirectoryLevel2: "" }; },
    selectCompanyDirectoryRoute: (route) => {
      ui = {
        ...ui,
        selectedEntryId: "",
        wikiDirectoryType: "公司",
        activeType: "公司",
        companyDirectoryLevel1: route.level1 || "",
        companyDirectoryLevel2: route.level2 || "",
        companyDirectoryLayout: route.layout || "list",
        companyDirectoryPage: Math.max(1, Number.parseInt(route.page, 10) || 1)
      };
    },
    selectWikiTypeRoute: (type, options = {}) => {
      ui = {
        ...ui,
        selectedEntryId: "",
        wikiDirectoryType: type,
        activeType: type,
        companyDirectoryPage: Math.max(1, Number.parseInt(options.page, 10) || 1),
        researchGraphFilter: options.graphFilter || null,
        industryContentType: type === "行业" ? String(options.contentType || "") : ""
      };
    },
    clearCompanyDirectoryRoute: () => { ui = { ...ui, companyDirectoryLevel1: "", companyDirectoryLevel2: "" }; },
    getBackendHydrated: () => Boolean(ui.backendHydrated),
    current: () => ui
  };
}

function createRouteController(deps = {}) {
  return create({
    getState: () => ({ entries: [] }),
    reviewViewModel: { selectExistingOrFirstDraft: () => {} },
    history: { replaceState: () => {} },
    ...deps
  });
}

module.exports = {
  createAppViewModel,
  createRouteController
};
