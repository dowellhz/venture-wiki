const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-workflow-controller-registry.js");

function createFactoryRoot(calls) {
  const simple = (name, value = {}) => ({
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  });
  return {
    WikiCompanyDirectoryModel: simple("companyDirectoryModel", {
      getCompanyCurrentStage: () => "",
      getCompanyEntryLevel1Categories: () => [],
      formatCompanyCategoryText: () => "",
      formatEntryIngestTime: () => "",
      buildPaginationPages: () => []
    }),
    WikiPersonFactModel: simple("personFactModel", {}),
    WikiPersonDirectoryModel: simple("personDirectoryModel", {}),
    WikiLocalDraftModel: simple("localDraftModel", { buildSections: () => [] }),
    WikiDirectoryViewModel: simple("wikiDirectoryViewModel", {
      getCompanyTaxonomy: () => [],
      countCompaniesInLevel2: () => 0
    }),
    WikiDirectoryView: simple("wikiDirectoryView", {
      renderTypeDirectory: () => "",
      renderWikiHomeDirectory: () => ""
    }),
    WikiIngestViewModel: simple("ingestViewModel", { getPending: () => null }),
    WikiAppIngestPendingFactory: simple("ingestPendingFactory", {
      createIngestPending: () => "ingest",
      createRegeneratePending: () => "regen",
      createLintResearchPending: () => "lint"
    }),
    WikiEntryDetailModel: {},
    WikiEntryDetailViewModel: simple("entryDetailViewModel", {}),
    WikiReviewViewModel: simple("reviewViewModel", {}),
    WikiLocalDraftController: simple("localDraftController", {}),
    WikiReviewActionController: simple("reviewActionController", {}),
    WikiCompanyDirectoryPageView: simple("companyDirectoryPageView", {}),
    WikiCompanyDirectoryPageController: simple("companyDirectoryPageController", {}),
    WikiBatchIngestView: simple("batchIngestView", {}),
    WikiBatchIngestController: simple("batchIngestController", {})
  };
}

test("app workflow controller registry creates directory, review and ingest controllers", () => {
  const calls = [];
  const onPersonDuplicateReviewResolved = () => {};
  const controllers = registry.create({
    factoryRoot: createFactoryRoot(calls),
    query: () => null,
    documentRef: {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    wikiDirectoryClient: {},
    logger: {},
    templates: {},
    investmentFieldTaxonomy: [],
    escapeHtml: (value) => value,
    renderBreadcrumb: () => "",
    navIcon: () => "",
    utilityIcon: () => "",
    categoryIcon: () => "",
    parseTimestampMs: Number,
    resolveEntryIngestedAt: () => "",
    formatDisplayTimestamp: () => "",
    formatCompanyAliases: () => "",
    id: () => "id",
    now: () => "now",
    getDisplayState: () => ({ entries: [], drafts: [], sources: [] }),
    getState: () => ({ entries: [], drafts: [], sources: [] }),
    setState: () => {},
    getUiState: () => ({}),
    setUiState: () => {},
    getSelectedDraftId: () => "",
    setSelectedDraftId: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    getWikiDirectoryType: () => "公司",
    setSelectedEntryId: () => {},
    setWikiDirectoryType: () => {},
    buildEntrySourceRows: () => [],
    entrySourceTypeLabel: () => "",
    normalizeCompanyLookupName: (value) => value,
    parseCompanyAliases: () => [],
    readDraftForm: () => ({}),
    syncCompanyIntroSection: () => {},
    normalizeTimestamp: (value) => value,
    switchView: () => {},
    render: () => {},
    renderBackendStatus: () => {},
    alertUser: () => {},
    onPersonDuplicateReviewResolved,
    selectPublishedEntryRoute: () => {},
    syncUrlState: () => {},
    renderWikiRoute: () => {},
    globalSearchController: {
      renderGlobalSearchMain: () => "",
      hasSubmittedSearch: () => false
    },
    rememberUploader: () => {},
    hydrateServerState: async () => {}
  });

  assert.equal(typeof controllers.companyDirectoryModel.getCompanyCurrentStage, "function");
  assert.equal(controllers.createIngestPending(), "ingest");
  assert.equal(controllers.createRegeneratePending(), "regen");
  assert.equal(controllers.createLintResearchPending(), "lint");
  assert.ok(calls.some(([name]) => name === "companyDirectoryPageController"));
  assert.ok(calls.some(([name]) => name === "batchIngestController"));
  assert.equal(
    calls.find(([name]) => name === "reviewActionController")[1].onPersonDuplicateReviewResolved,
    onPersonDuplicateReviewResolved
  );
});
