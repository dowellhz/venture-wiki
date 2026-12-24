const test = require("node:test");
const assert = require("node:assert/strict");

const adminPageApi = require("../frontend/app-admin-page-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const adminViewModel = {
    getServerInfo: () => ({ connectors: [] }),
    getModelConfig: () => ({ model: "m" }),
    getRuntimeConfig: () => ({ model: { name: "runtime" } }),
    getFeishuTestResult: () => null,
    getModelTestResult: () => null,
    getWebSearchTestResult: () => null,
    getTaxonomyEditorMessage: () => "ok",
    shouldHydrateWikiLintStatus: () => false,
    setDeferredUserManagementRender: (value) => calls.push(["deferUser", value]),
    setDeferredAdminConfigRender: (value) => calls.push(["deferConfig", value])
  };
  const controller = adminPageApi.create({
    query: () => null,
    apiBase: "http://127.0.0.1:1234",
    getCurrentView: () => "admin",
    getConnectors: () => [{ id: "fallback" }],
    getState: () => ({
      lintFindings: [{ id: "finding" }],
      lintExecutions: [{ id: "execution" }],
      lintRuns: [{ id: "run" }],
      lintConfig: { enabled: true },
      lintHealth: { ok: true },
      lintPage: { page: 1 }
    }),
    getCompanyTaxonomy: () => [{ level1: "AI", level2: ["应用"] }],
    adminViewModel,
    authViewModel: { getAuthState: () => ({ authenticated: true }) },
    appViewModel: { getAuditEvents: () => [{ id: "audit" }] },
    adminRenderController: {
      shouldDeferUserManagementRender: () => false,
      shouldDeferAdminConfigRender: () => false
    },
    userManagementDraftController: {
      captureUserManagementDraft: () => calls.push(["capture"]),
      restoreUserManagementDraft: () => calls.push(["restore"])
    },
    isCurrentUserAdmin: () => true,
    hydrateWikiLintStatus: () => calls.push(["hydrateLint"]),
    escapeHtml: (value) => String(value || ""),
    adminView: {
      renderAdminView: (input) => calls.push(["render", input])
    },
    ...overrides
  });
  return { controller, calls, adminViewModel };
}

test("app admin page controller renders user view for non-admin admin route", () => {
  const { controller, calls } = createController({ isCurrentUserAdmin: () => false });

  controller.renderAdmin();

  assert.equal(calls[0][0], "capture");
  assert.equal(calls[1][0], "render");
  assert.equal(calls[1][1].activeView, "user");
  assert.equal(calls[2][0], "restore");
});

test("app admin page controller defers focused user management render", () => {
  const { controller, calls } = createController({
    getCurrentView: () => "user",
    adminRenderController: {
      shouldDeferUserManagementRender: () => true,
      shouldDeferAdminConfigRender: () => false
    }
  });

  controller.renderAdmin();

  assert.deepEqual(calls, [["capture"], ["deferUser", true]]);
});

test("app admin page controller renders full admin payload", () => {
  const { controller, calls } = createController();

  controller.renderAdmin();

  assert.deepEqual(calls.slice(0, 3), [["capture"], ["deferUser", false], ["deferConfig", false]]);
  const renderCall = calls.find((call) => call[0] === "render");
  assert.equal(renderCall[1].activeView, "admin");
  assert.deepEqual(renderCall[1].auditEvents, [{ id: "audit" }]);
  assert.deepEqual(renderCall[1].taxonomy, [{ level1: "AI", level2: ["应用"] }]);
  assert.deepEqual(renderCall[1].connectors, [{ id: "fallback" }]);
  assert.equal(calls.at(-1)[0], "restore");
});
