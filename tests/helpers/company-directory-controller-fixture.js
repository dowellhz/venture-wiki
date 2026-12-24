"use strict";

require("../../frontend/company-directory-page-view.js");
const {
  create
} = require("../../frontend/company-directory-page-controller.js");

function createCompanyDirectoryController(dom, overrides = {}) {
  return create({
    $: (selector) => dom.window.document.querySelector(selector),
    documentRef: dom.window.document,
    wikiDirectoryView: { renderCompanyListPage: () => "" },
    syncUrlState: () => {},
    renderWikiRoute: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    hasSubmittedSearch: () => false,
    ...overrides
  });
}

module.exports = {
  createCompanyDirectoryController
};
