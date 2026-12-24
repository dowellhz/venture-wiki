const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-entry-editor-controller-registry.js");

function simpleFactory(name, calls, value = {}) {
  return {
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  };
}

test("app entry editor controller registry creates editor, action and source controllers", () => {
  const calls = [];
  const factoryRoot = {
    WikiRichTextEditorView: simpleFactory("richTextEditorView", calls, {}),
    WikiRichTextEditorController: simpleFactory("richTextEditorController", calls, {
      bindEntryCompanyIntroSync: () => {},
      mountEntryCompanyIntroEditor: () => {},
      mountEntrySectionEditors: () => {}
    }),
    WikiAppInlineEntryEditorController: simpleFactory("inlineEntryEditorController", calls, {}),
    WikiAppReviewRenderController: simpleFactory("reviewRenderController", calls, {}),
    WikiEntryEditView: simpleFactory("entryEditView", calls, {}),
    WikiEntryEditController: simpleFactory("entryEditController", calls, {}),
    WikiPersonFactModel: simpleFactory("personFactModel", calls, {}),
    WikiEntryActionController: simpleFactory("entryActionController", calls, {}),
    WikiEntryDetailModel: { citationRefsForSource: () => [] },
    WikiEntrySourceManagerView: simpleFactory("entrySourceManagerView", calls, {}),
    WikiEntrySourceManager: simpleFactory("entrySourceManager", calls, { updateRegenerateButtonState: () => {} }),
    WikiEntrySourceView: simpleFactory("entrySourceView", calls, {}),
    WikiAppEntrySourceActionsController: simpleFactory("entrySourceActionsController", calls, {}),
    WikiEntryQaView: simpleFactory("entryQaView", calls, {})
  };
  const entrySharedModel = {
    formatCompanyAliasesForEdit: () => "",
    entryDetailModelDeps: () => ({}),
    shouldShowIgnoreSourceWarning: () => false,
    sourceRowAnchor: () => "",
    sourceArchiveRelativeFile: () => "",
    dedupeEntryQaCitations: () => [],
    citationDisplayUrl: () => "",
    entryQaCitationCode: () => ""
  };

  const controllers = registry.create({
    factoryRoot,
    query: () => null,
    queryAll: () => [],
    documentRef: {},
    windowRef: {},
    requestAnimationFrameRef: () => {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    ingestClient: {},
    stateClient: {},
    getState: () => ({}),
    getDisplayState: () => ({}),
    setState: () => {},
    getCurrentView: () => "wiki",
    setSelectedEntryId: () => {},
    getSelectedDraftId: () => "",
    setSelectedDraftId: () => {},
    setWikiDirectoryType: () => {},
    getActiveEntrySourceType: () => "all",
    appViewModel: { getAuditEvents: () => [], setBackendAvailable: () => {} },
    qaViewModel: {},
    entryDetailViewModel: {
      markSourceDirty: () => {},
      isSourceDirty: () => false
    },
    reviewViewModel: {},
    ingestViewModel: {},
    localDraftModel: { buildSections: () => [], summarize: () => "" },
    usCompanyModule: { openCompanyDetail: async () => {} },
    appDashboardView: { renderBackendStatus: () => {} },
    entrySharedModel,
    entryDetailController: { ensureEntryDetailHydrated: () => {} },
    templates: {},
    navIcon: () => "",
    escapeHtml: (value) => String(value),
    excerpt: () => "",
    formatDisplayTimestamp: () => "",
    formatSourceTimestamp: () => "",
    shortenCitationUrl: () => "",
    formatRichText: () => "",
    formatEditorText: () => "",
    summarizeCompanyIntroSection: () => "",
    syncCompanyIntroSection: () => {},
    parseCompanyAliases: () => [],
    cssEscape: (value) => value,
    inlineEditLabel: () => "",
    renderCurrentEntrySurface: () => "",
    renderEntryDetail: () => "",
    render: () => {},
    saveState: () => {},
    switchView: () => {},
    id: () => "id",
    now: () => "now",
    apiPath: (path) => path,
    alertUser: () => {},
    confirmUser: () => true,
    navigateTo: () => {}
  });

  assert.ok(controllers.entryQaView);
  assert.ok(calls.some(([name]) => name === "entryEditController"));
  assert.ok(calls.some(([name]) => name === "entrySourceManager"));
  assert.ok(calls.some(([name]) => name === "entrySourceActionsController"));
});
