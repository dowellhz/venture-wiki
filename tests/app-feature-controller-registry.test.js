const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-feature-controller-registry.js");

function simpleFactory(name, calls, value = {}) {
  return {
    create: (deps) => {
      calls.push([name, deps]);
      return value;
    }
  };
}

test("app feature controller registry creates base feature controllers", () => {
  const calls = [];
  const factoryRoot = {
    WikiAppDirectoryRenderer: simpleFactory("appDirectoryRenderer", calls, {
      navIcon: () => "",
      categoryIcon: () => "",
      utilityIcon: () => "",
      renderBreadcrumb: () => ""
    }),
    WikiAppEntrySourceFormatters: simpleFactory("appEntrySourceFormatters", calls, {
      entrySourceTypeLabel: () => "",
      formatSourceTimestamp: () => "",
      shortenCitationUrl: () => "",
      browserFileDownloadUrl: () => ""
    }),
    WikiAppCompanyIntroSync: {
      syncCompanyIntroSection: () => {},
      summarizeCompanyIntroSection: () => ""
    },
    WikiGlobalSearchController: simpleFactory("globalSearchController", calls, {}),
    WikiAppControllerRegistry: {
      createAdminControllers: (deps) => {
        calls.push(["adminControllers", deps]);
        return {
          adminViewModel: {
            getRuntimeConfig: () => ({}),
            setRuntimeConfig: () => {},
            getAuditEvents: () => []
          },
          runtimeConfigController: {},
          adminActionController: {}
        };
      },
      createFinancingRadarControllers: (deps) => {
        calls.push(["financingRadarControllers", deps]);
        return { financingRadarViewModel: {}, financingRadarActionController: {} };
      },
      createStatusControllers: (deps) => {
        calls.push(["statusControllers", deps]);
        return { statusViewModel: {}, statusController: {} };
      }
    },
    WikiAppDashboardView: simpleFactory("appDashboardView", calls, { renderBackendStatus: () => {} }),
    WikiAppStateSyncController: simpleFactory("appStateSyncController", calls, {}),
    WikiUsCompanyModule: simpleFactory("usCompanyModule", calls, {}),
    WikiQaViewModel: simpleFactory("qaViewModel", calls, {}),
    WikiAuthViewModel: simpleFactory("authViewModel", calls, {}),
    WikiAppAuxiliaryPageRenderer: simpleFactory("auxiliaryPageRenderer", calls, {}),
    WikiAppUserManagementDraft: simpleFactory("userManagementDraftController", calls, {})
  };

  const controllers = registry.create({
    factoryRoot,
    query: () => null,
    documentRef: {},
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    stateClient: {},
    appViewModel: {
      selectWikiSearchRoute: () => {},
      getAuditEvents: () => []
    },
    wikiConfig: { templates: { 公司: {} }, connectors: [{ id: "feishu" }] },
    getState: () => ({}),
    setState: () => {},
    getCurrentView: () => "wiki",
    escapeHtml: (value) => String(value),
    excerpt: () => "",
    formatRichText: () => "",
    formatAuditTime: () => "",
    formatDisplayTimestamp: () => "",
    cssEscape: (value) => value,
    hydrateAuditEvents: async () => {},
    hydrateWikiLintStatus: async () => {},
    renderAdmin: () => {},
    render: () => {},
    renderEntryDetail: () => {},
    renderFinancingRadar: () => {},
    renderUsCompanyDirectory: () => {},
    renderUsCompanyRadar: () => {},
    syncUrlState: () => {},
    switchView: () => {},
    normalizeCompanyTaxonomy: (value) => value,
    readInputValue: () => "",
    apiPath: (path) => path,
    mergeUsCompanyDetailPayload: () => {},
    saveState: () => {},
    formatTokenCount: (value) => String(value),
    isCurrentUserAdmin: () => true,
    defaultCompanyTaxonomy: []
  });

  assert.equal(controllers.templates.公司.constructor, Object);
  assert.equal(controllers.connectors[0].id, "feishu");
  assert.ok(controllers.appDashboardView);
  assert.ok(controllers.usCompanyModule);
  assert.ok(calls.some(([name]) => name === "financingRadarControllers"));
  assert.equal(calls.find(([name]) => name === "appDashboardView")[1].isCurrentUserAdmin(), true);
});
