const assert = require("node:assert/strict");
const test = require("node:test");

const { create } = require("../frontend/app-event-binding-controller.js");

function createController(overrides = {}) {
  const created = [];
  const bound = [];
  const appViewModel = {
    selectWikiHomeRoute: () => "home",
    selectWikiTypeRoute: () => "type",
    selectEntryRoute: () => "entry"
  };
  const controller = create({
    query: () => null,
    documentRef: { nodeType: 9 },
    logger: { error: () => {} },
    appEvents: { bind: (payload) => bound.push(payload) },
    appActionsController: {
      create: (payload) => {
        created.push(payload);
        return { actionPayload: payload };
      }
    },
    appViewModel,
    stateClient: { kind: "state" },
    wikiDirectoryViewModel: { kind: "directory" },
    readCurrentView: () => "wiki",
    readWikiDirectoryType: () => "公司",
    readDirectoryLevel1: () => "AI",
    readDirectoryLevel2: () => "应用",
    readDirectoryLayout: () => "list",
    readCompanyDirectoryLevel1: () => "公司AI",
    readCompanyDirectoryLevel2: () => "公司应用",
    readCompanyDirectoryLayout: () => "cards",
    readResearchGraphFilter: () => ({ key: "graph" }),
    selectCompanyDirectoryRoute: () => "companyRoute",
    switchView: () => "switch",
    renderWikiRoute: () => "wikiRoute",
    renderWikiEntryRoute: () => "entryRoute",
    renderWikiDirectoryRoute: () => "directoryRoute",
    renderWikiDirectoryPageRoute: () => "directoryPageRoute",
    renderCompanyDirectoryPageRoute: () => "companyPageRoute",
    syncUrlState: () => "sync",
    render: () => "render",
    deferRender: () => "defer",
    clearGlobalSearch: () => "clearSearch",
    hydrateFinancingRadarStatus: () => "radar",
    hydrateUsCompanyRadarStatus: () => "usRadar",
    appActions: {
      renderCurrentEntrySurface: () => "surface",
      openSourceArchive: () => "archive",
      processBatchIngestion: () => "batch"
    },
    entryActions: { createManualEntry: () => "manual" },
    reviewActions: {
      approveDraft: () => "approve",
      autoFixSelectedDraft: () => "fix",
      rejectDraft: () => "reject"
    },
    ingestActions: {
      processIngestion: () => "ingest",
      researchCompany: () => "research"
    },
    qaActions: {
      askQuestion: () => "ask",
      openEntryQaSource: () => "source"
    },
    adminActions: { subscribeWeeklyFinancingEmail: () => "subscribe" },
    ...overrides
  });
  return { controller, created, bound, appViewModel };
}

test("app event binding controller creates app event actions from grouped dependencies", () => {
  const { controller, created, appViewModel } = createController();

  const actions = controller.createActions();
  const payload = created[0];

  assert.equal(actions.actionPayload, payload);
  assert.equal(payload.getCurrentView(), "wiki");
  assert.equal(payload.getWikiDirectoryType(), "公司");
  assert.equal(payload.getDirectoryLevel1(), "AI");
  assert.equal(payload.getCompanyDirectoryLayout(), "cards");
  assert.equal(payload.selectWikiHomeRoute, appViewModel.selectWikiHomeRoute);
  assert.equal(payload.selectWikiTypeRoute, appViewModel.selectWikiTypeRoute);
  assert.equal(payload.selectEntryRoute, appViewModel.selectEntryRoute);
  assert.equal(payload.openSourceArchive(), "archive");
  assert.equal(payload.renderEntryDetail(), "surface");
  assert.equal(payload.approveDraft(), "approve");
  assert.equal(payload.processIngestion(), "ingest");
  assert.equal(payload.researchCompany(), "research");
  assert.equal(payload.createManualEntry(), "manual");
  assert.equal(payload.askQuestion(), "ask");
  assert.equal(payload.openEntryQaSource(), "source");
  assert.equal(payload.subscribeWeeklyFinancingEmail(), "subscribe");
});

test("app event binding controller binds actions to app events", () => {
  const { controller, bound } = createController();

  controller.bind();

  assert.equal(bound.length, 1);
  assert.equal(bound[0].document.nodeType, 9);
  assert.equal(bound[0].actions.actionPayload.getCurrentView(), "wiki");
});
