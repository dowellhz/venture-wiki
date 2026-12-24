const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../frontend/app-boot-controller-registry.js");

test("app boot controller registry binds events and starts startup controller", () => {
  const calls = [];
  const factoryRoot = {
    WikiAppEventActionsFactory: {
      create: (deps) => {
        calls.push(["eventActions", deps.controllers.appShellController.id]);
        return { appActions: { ping: () => {} } };
      }
    },
    WikiAppEventBindingController: {
      create: (deps) => {
        calls.push(["eventBinding", Boolean(deps.appActions)]);
        return { bind: () => calls.push(["bind"]) };
      }
    },
    WikiAppStartupController: {
      create: (deps) => {
        calls.push(["startup", deps.appVersion]);
        return { start: () => calls.push(["start"]) };
      }
    }
  };

  const controllers = {
    appShellController: { id: "shell" },
    globalSearchController: { clearGlobalSearch: () => {} },
    financingRadarActionController: { hydrateFinancingRadarStatus: () => {} },
    usCompanyModule: { hydrateRadarStatus: () => {} },
    appRouteController: { handlePopState: () => {} },
    ingestSupportController: { hydrateUploaderInput: () => {} },
    authController: {
      renderAuthScreen: () => {},
      hydrateAuthState: () => {}
    },
    batchIngestController: { hydrateLastStatus: () => {} }
  };
  const helpers = {
    readCurrentView: () => "wiki",
    readWikiDirectoryType: () => "公司",
    readDirectoryLevel1: () => "",
    readDirectoryLevel2: () => "",
    readDirectoryLayout: () => "cards",
    readCompanyDirectoryLevel1: () => "",
    readCompanyDirectoryLevel2: () => "",
    readCompanyDirectoryLayout: () => "cards",
    readResearchGraphFilter: () => null,
    selectCompanyDirectoryRoute: () => {},
    switchView: () => {},
    renderWikiRoute: () => {},
    renderWikiEntryRoute: () => {},
    renderWikiDirectoryRoute: () => {},
    renderWikiDirectoryPageRoute: () => {},
    renderCompanyDirectoryPageRoute: () => {},
    syncUrlState: () => {},
    render: () => {},
    deferRender: () => {},
    syncIngestForms: () => {},
    applyRouteFromUrl: () => {},
    hydrateServerState: async () => {}
  };

  const boot = registry.create({
    factoryRoot,
    query: () => null,
    documentRef: {},
    windowRef: {},
    apiBase: "http://127.0.0.1:1234",
    appVersion: "v-test",
    appViewModel: {},
    stateClient: {},
    wikiDirectoryViewModel: {},
    controllers,
    helpers
  });

  assert.ok(boot.appEventBindingController);
  assert.deepEqual(calls, [
    ["eventActions", "shell"],
    ["eventBinding", true],
    ["bind"],
    ["startup", "v-test"],
    ["start"]
  ]);
});
