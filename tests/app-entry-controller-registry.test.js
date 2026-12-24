const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-entry-controller-registry.js");

function simpleFactory(name, calls, value = {}) {
  return {
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  };
}

test("app entry controller registry creates detail, source, qa and editor controllers", () => {
  const calls = [];
  const factoryRoot = {
    WikiEntrySharedModel: simpleFactory("entrySharedModel", calls, {
      dedupeEntrySourceRows: () => [],
      sourceRowAnchor: () => "",
      renderCompanyAliasTags: () => "",
      formatCompanyAliasesForEdit: () => "",
      sourceArchiveRelativeFile: () => "",
      dedupeEntryQaCitations: () => [],
      citationDisplayUrl: () => "",
      entryQaCitationCode: () => ""
    }),
    WikiEntryContentRenderer: simpleFactory("entryContentRenderer", calls, {
      stripDisplaySourceMarkers: (value) => value,
      formatEntrySection: () => "",
      renderEntryMainBody: () => ""
    }),
    WikiEntryVersionController: simpleFactory("entryVersionController", calls, {
      renderEntryFieldVersionPanel: () => "",
      renderEntryVersionPanel: () => ""
    }),
    WikiEntryDetailModel: { buildEntryToc: () => [] },
    WikiEntryDetailController: simpleFactory("entryDetailController", calls, {}),
    WikiAppUsCompanyBridge: simpleFactory("usCompanyBridge", calls, {}),
    WikiAppSourceController: simpleFactory("appSourceController", calls, { openSourceArchive: () => {} }),
    WikiAppEntryEditorControllerRegistry: simpleFactory("entryEditorRegistry", calls, { entryQaView: { id: "qa_view" } }),
    WikiQaController: simpleFactory("qaController", calls, {})
  };

  const controllers = registry.create({
    factoryRoot,
    query: () => null,
    documentRef: {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    stateClient: {},
    getState: () => ({ sources: [] }),
    setState: () => {},
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "",
    setSelectedEntryId: () => {},
    appViewModel: {},
    authViewModel: { getCurrentUsername: () => "admin" },
    qaViewModel: {
      getQaResult: () => null,
      setQaResult: () => {},
      getQaMessages: () => [],
      setQaMessages: () => {},
      getEntryQaState: () => ({}),
      setEntryQaState: () => {},
      getEntryQaHistory: () => [],
      setEntryQaHistory: () => {}
    },
    entryDetailViewModel: { getEntrySourceRows: () => [] },
    usCompanyModule: {},
    renderBreadcrumb: () => "",
    categoryIcon: () => "",
    escapeHtml: (value) => String(value),
    excerpt: () => "",
    formatAuditTime: () => "",
    formatDisplayTimestamp: () => "",
    browserFileDownloadUrl: () => "",
    formatIntroParagraphs: () => "",
    formatRichText: () => "",
    formatMarkdownDocument: () => "",
    formatFinancialDataText: () => "",
    formatFinancialDataStructure: () => "",
    formatFinancingHistoryText: () => "",
    sourceReferenceCode: () => "",
    buildEntrySourceRows: () => [],
    entryReferenceCode: () => "",
    renderLiveEntryBanner: () => "",
    renderEntryInlineEdit: () => "",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCurrentEntrySurface: () => "",
    renderEntryDetail: () => "",
    renderQa: () => "",
    renderAdmin: () => "",
    deferRender: () => {},
    mountInlineEntryEditor: () => {},
    apiPath: (path) => path,
    hydrateAuditEvents: async () => {},
    isCurrentUserAdmin: () => true
  });

  assert.equal(controllers.entryQaView.id, "qa_view");
  assert.ok(calls.some(([name]) => name === "entryDetailController"));
  assert.ok(calls.some(([name]) => name === "entryEditorRegistry"));
  assert.ok(calls.some(([name]) => name === "qaController"));
});
