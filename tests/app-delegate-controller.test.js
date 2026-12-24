const test = require("node:test");
const assert = require("node:assert/strict");

const delegateApi = require("../frontend/app-delegate-controller.js");

test("app delegate controller delegates utility and state helpers", () => {
  const calls = [];
  const delegates = delegateApi.create({
    apiBase: "http://127.0.0.1:1234",
    appUtilityController: {
      id: (prefix) => `${prefix}_1`,
      now: () => "now",
      apiPath: (path) => `/api${path}`,
      cssEscape: (value) => `css:${value}`,
      readInputValue: (selector) => `value:${selector}`,
      formatTokenCount: (value) => `${value}t`
    },
    clientLogService: { send: (event, detail) => calls.push(["send", event, detail]) },
    initialStateFactory: {
      createDefaultState: (options) => ({ options })
    },
    stateSchemaVersion: "schema-v1",
    companyTaxonomy: [{ level1: "医疗" }],
    getRefs: () => ({})
  });

  assert.equal(delegates.id("entry"), "entry_1");
  assert.equal(delegates.now(), "now");
  assert.equal(delegates.apiPath("/state"), "/api/state");
  assert.equal(delegates.cssEscape("a"), "css:a");
  assert.equal(delegates.readInputValue("#name"), "value:#name");
  assert.equal(delegates.formatTokenCount(12), "12t");
  assert.deepEqual(delegates.seedState(), {
    options: { schemaVersion: "schema-v1", companyTaxonomy: [{ level1: "医疗" }] }
  });

  delegates.sendClientLog("event", { ok: true });
  assert.deepEqual(calls, [["send", "event", { ok: true }]]);
});

test("app delegate controller delegates shell, entry and route helpers", async () => {
  const calls = [];
  const refs = {
    appStateSyncController: {
      saveState: () => calls.push(["saveState"]),
      hydrateAuditEvents: async (limit) => calls.push(["hydrateAuditEvents", limit])
    },
    appShellController: {
      hydrateServerState: async () => calls.push(["hydrateServerState"]),
      render: (options) => calls.push(["render", options]),
      switchView: (view, options) => calls.push(["switchView", view, options]),
      enforceCurrentViewPermissions: () => calls.push(["enforce"])
    },
    appShellSupportController: {
      canAccessView: (view) => view !== "admin",
      renderNavigationPermissions: () => calls.push(["nav"])
    },
    appEntrySurfaceController: {
      renderEntryDetailFromLiveUpdate: () => calls.push(["live"]),
      rebuildResearchGraph: async (entryId) => calls.push(["rebuild", entryId])
    },
    appRouteController: {
      syncUrlState: (options) => calls.push(["syncUrlState", options])
    },
    wikiRouteActionsController: {
      renderWikiRoute: () => calls.push(["renderWikiRoute"])
    },
    authViewModel: { getAuthState: () => ({ loading: false }) },
    isCurrentUserAdmin: () => false
  };
  const delegates = delegateApi.create({
    apiBase: "http://127.0.0.1:1234",
    appUtilityController: {},
    clientLogService: {},
    initialStateFactory: {},
    getRefs: () => refs
  });

  delegates.saveState();
  await delegates.hydrateAuditEvents();
  await delegates.hydrateServerState();
  delegates.render({ silent: true });
  delegates.switchView("wiki", { replace: true });
  delegates.enforceViewPermissions();
  delegates.renderNavigationPermissions();
  delegates.renderEntryDetailFromLiveUpdate();
  await delegates.rebuildResearchGraph("entry_1");
  delegates.syncUrlState({ replace: true });
  delegates.renderWikiRoute();

  assert.equal(delegates.canAccessView("admin"), false);
  assert.deepEqual(calls, [
    ["saveState"],
    ["hydrateAuditEvents", 20],
    ["hydrateServerState"],
    ["render", { silent: true }],
    ["switchView", "wiki", { replace: true }],
    ["enforce"],
    ["nav"],
    ["live"],
    ["rebuild", "entry_1"],
    ["syncUrlState", { replace: true }],
    ["renderWikiRoute"]
  ]);
});
