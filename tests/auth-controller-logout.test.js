const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/auth-controller.js");
async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
}

function restoreGlobals(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete global[key];
    else global[key] = value;
  }
}

test("logout renders the auth screen after clearing session state", async () => {
  const calls = [];
  const previous = {
    requestAnimationFrame: global.requestAnimationFrame,
    setTimeout: global.setTimeout
  };
  global.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  global.setTimeout = (fn) => {
    fn();
    return 1;
  };
  const authState = { current: { loading: false, authenticated: true, user: { username: "admin" }, users: [], message: "" } };
  const controller = create({
    $: () => null,
    apiClient: {
      postJson: async () => {
        calls.push("logout-api");
        return { ok: true };
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "请先登录",
    escapeHtml: String,
    cssEscape: String,
    getAuthState: () => authState.current,
    setAuthState: (nextState) => {
      authState.current = nextState;
      return authState.current;
    },
    getAuthUsersHydrating: () => false,
    setAuthUsersHydrating: () => {},
    getAuthUserActionPending: () => false,
    setAuthUserActionPending: () => {},
    getAuthLogoutPending: () => false,
    setAuthLogoutPending: (value) => calls.push(`logout-pending:${value}`),
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: (value) => calls.push(`backend:${value}`),
    documentRef: {
      documentElement: {
        classList: {
          toggle: (name, enabled) => calls.push(`session-class:${name}:${enabled}`)
        }
      }
    },
    hydrateAuthUsers: async () => {},
    startAuthenticatedServices: () => {},
    hydrateServerState: async () => {},
    hydrateLastBatchIngestStatus: async () => {},
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      showLogoutOverlay: () => calls.push("show-logout"),
      renderAuthScreen: (state) => calls.push(`render-auth:${state.authenticated}:${state.message}`),
      removeLogoutOverlay: () => calls.push("remove-logout")
    }
  });

  await controller.logoutSiteAdmin();
  await flushAsync();

  assert.equal(authState.current.authenticated, false);
  assert.equal(authState.current.message, "已退出登录");
  assert.deepEqual(calls, [
    "logout-pending:true",
    "show-logout",
    "session-class:auth-session-hinted:false",
    "backend:false",
    "render",
    "render-auth:false:已退出登录",
    "remove-logout",
    "logout-api",
    "logout-pending:false"
  ]);
  restoreGlobals(previous);
});
