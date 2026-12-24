const test = require("node:test");
const assert = require("node:assert/strict");

const initialStateFactory = require("../frontend/app-initial-state-factory.js");

test("app initial state factory selects first draft for ui state", () => {
  const state = { drafts: [{ id: "draft_1" }] };

  const uiState = initialStateFactory.createUiState(state);

  assert.equal(uiState.currentView, "wiki");
  assert.equal(uiState.selectedDraftId, "draft_1");
  assert.equal(uiState.wikiDirectoryType, "公司");
  assert.equal(uiState.directoryLayout, "list");
  assert.equal(uiState.companyDirectoryLayout, "list");
  assert.equal(uiState.companyDirectoryStageFilters instanceof Set, true);
  assert.equal(uiState.activeEntrySourceType, "all");
});

test("app initial state factory creates default persisted state", () => {
  const companyTaxonomy = [{ name: "医疗" }];

  const state = initialStateFactory.createDefaultState({
    schemaVersion: "schema-v1",
    companyTaxonomy
  });

  assert.deepEqual(state, {
    schemaVersion: "schema-v1",
    companyTaxonomy,
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    personDuplicateReviewQueue: [],
    personDuplicateReviewSummary: null
  });
});
