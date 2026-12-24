const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/auth-controller.js");
test("login waits for bootstrap hydration before rendering the app", async () => {
  const calls = [];
  const authState = { current: { loading: false, authenticated: false, user: null, users: [], message: "" } };
  let bootstrapRequested = false;
  let resolveBootstrap;
  const bootstrapPromise = new Promise((resolve) => {
    resolveBootstrap = resolve;
  });
  const controller = create({
    $: (selector) => {
      if (selector === "#authUsernameInput") return { value: "admin" };
      if (selector === "#authPasswordInput") return { value: "secret" };
      return null;
    },
    apiClient: {
      postJson: async () => {
        calls.push("login");
        return { ok: true, user: { username: "admin" } };
      },
      requestJson: async () => {
        throw new Error("fallback should not be used");
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "",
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
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: () => {},
    hydrateAuthUsers: async () => {},
    hydrateAuthBootstrap: () => {
      bootstrapRequested = true;
      return bootstrapPromise;
    },
    applyServerCorePayload: async (payload) => calls.push(`apply:${payload.state.entries.length}`),
    startAuthenticatedServices: () => calls.push("start-services"),
    hydrateServerState: async () => calls.push("hydrate-core"),
    hydrateLastBatchIngestStatus: () => {
      calls.push("hydrate-batch");
      return Promise.resolve();
    },
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      renderAuthScreen: () => calls.push("render-auth")
    }
  });

  const loginPromise = controller.loginSiteAdmin({ preventDefault() {} });
  await flushAsync();

  assert.equal(authState.current.authenticated, true);
  assert.equal(bootstrapRequested, true);
  assert.deepEqual(calls, ["render-auth", "login", "start-services"]);

  resolveBootstrap({
    ok: true,
    authenticated: true,
    user: { username: "admin" },
    state: { entries: [{ id: "entry_1" }] }
  });
  await loginPromise;

  assert.deepEqual(calls, ["render-auth", "login", "start-services", "apply:1", "hydrate-batch"]);
});

test("login uses bootstrap payload to hydrate core state", async () => {
  const calls = [];
  const authState = { current: { loading: false, authenticated: false, user: null, users: [], message: "" } };
  const controller = create({
    $: (selector) => {
      if (selector === "#authUsernameInput") return { value: "admin" };
      if (selector === "#authPasswordInput") return { value: "secret" };
      return null;
    },
    apiClient: {
      postJson: async () => {
        calls.push("login");
        return { ok: true, user: { username: "admin" } };
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "",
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
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: () => {},
    hydrateAuthUsers: async () => {},
    hydrateAuthBootstrap: async () => {
      calls.push("bootstrap");
      return {
        ok: true,
        authenticated: true,
        user: { username: "admin" },
        state: { entries: [{ id: "entry_1" }] },
        serverInfo: { ok: true }
      };
    },
    applyServerCorePayload: async (payload) => calls.push(`apply:${payload.state.entries.length}`),
    startAuthenticatedServices: () => calls.push("start-services"),
    hydrateServerState: async () => calls.push("hydrate-core"),
    hydrateLastBatchIngestStatus: () => {
      calls.push("hydrate-batch");
      return Promise.resolve();
    },
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      renderAuthScreen: () => calls.push("render-auth")
    }
  });

  await controller.loginSiteAdmin({ preventDefault() {} });
  await flushAsync();

  assert.equal(authState.current.authenticated, true);
  assert.deepEqual(calls, ["render-auth", "login", "start-services", "bootstrap", "apply:1", "hydrate-batch"]);
});

test("login does not schedule a second core hydration for bootstrap state", async () => {
  const calls = [];
  const authState = { current: { loading: false, authenticated: false, user: null, users: [], message: "" } };
  const controller = create({
    $: (selector) => {
      if (selector === "#authUsernameInput") return { value: "admin" };
      if (selector === "#authPasswordInput") return { value: "secret" };
      return null;
    },
    apiClient: {
      postJson: async () => {
        calls.push("login");
        return { ok: true, user: { username: "admin" } };
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "",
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
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: () => {},
    hydrateAuthUsers: async () => {},
    hydrateAuthBootstrap: async () => {
      calls.push("bootstrap");
      return {
        ok: true,
        authenticated: true,
        user: { username: "admin" },
        state: { entries: [], __partialCore: true },
        serverInfo: { ok: true }
      };
    },
    applyServerCorePayload: async (payload) => calls.push(`apply:${payload.state.entries.length}`),
    startAuthenticatedServices: () => calls.push("start-services"),
    hydrateServerState: async () => calls.push("hydrate-core"),
    hydrateLastBatchIngestStatus: () => {
      calls.push("hydrate-batch");
      return Promise.resolve();
    },
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      renderAuthScreen: () => calls.push("render-auth")
    }
  });

  await controller.loginSiteAdmin({ preventDefault() {} });
  await flushAsync();

  assert.deepEqual(calls, ["render-auth", "login", "start-services", "bootstrap", "apply:0", "hydrate-batch"]);
});

test("login remains authenticated when post-login hydration fails", async () => {
  const calls = [];
  const authState = { current: { loading: false, authenticated: false, user: null, users: [], message: "" } };
  const controller = create({
    $: (selector) => {
      if (selector === "#authUsernameInput") return { value: "admin" };
      if (selector === "#authPasswordInput") return { value: "secret" };
      return null;
    },
    apiClient: {
      postJson: async () => {
        calls.push("login");
        return { ok: true, user: { username: "admin" } };
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "",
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
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: () => {},
    hydrateAuthUsers: async () => {},
    hydrateAuthBootstrap: async () => {
      calls.push("bootstrap");
      throw new Error("bootstrap timeout");
    },
    startAuthenticatedServices: () => calls.push("start-services"),
    hydrateServerState: async () => calls.push("hydrate-core"),
    hydrateLastBatchIngestStatus: async () => calls.push("hydrate-batch"),
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      renderAuthScreen: () => calls.push("render-auth")
    }
  });

  await controller.loginSiteAdmin({ preventDefault() {} });
  await flushAsync();

  assert.equal(authState.current.authenticated, true);
  assert.match(authState.current.message, /登录后初始化失败/);
  assert.deepEqual(calls, ["render-auth", "login", "start-services", "bootstrap", "render"]);
});

test("hydrateAuthState uses bootstrap payload to hydrate core state", async () => {
  const calls = [];
  const authState = { current: { loading: false, authenticated: false, user: null, users: [], message: "" } };
  const controller = create({
    $: () => null,
    apiClient: {
      requestJson: async (path) => {
        calls.push(`fallback:${path}`);
        return { ok: true, authenticated: false };
      }
    },
    apiBase: "http://127.0.0.1:1234",
    authSessionHintKey: "auth-test",
    authCheckingMessage: "",
    authRequiredMessage: "",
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
    setAuthLogoutPending: () => {},
    getUserManagementDraft: () => ({}),
    setUserManagementDraft: () => {},
    setBackendHydrated: () => {},
    hydrateAuthUsers: async () => {},
    hydrateAuthBootstrap: async () => {
      calls.push("bootstrap");
      return {
        ok: true,
        authenticated: true,
        user: { username: "admin" },
        state: { entries: [{ id: "entry_1" }] },
        serverInfo: { ok: true }
      };
    },
    applyServerCorePayload: async (payload) => calls.push(`apply:${payload.state.entries.length}`),
    startAuthenticatedServices: () => calls.push("start-services"),
    hydrateServerState: async () => calls.push("hydrate-core"),
    hydrateLastBatchIngestStatus: () => {
      calls.push("hydrate-batch");
      return Promise.resolve();
    },
    render: () => calls.push("render"),
    renderAdmin: () => {},
    authView: {
      renderAuthScreen: () => calls.push("render-auth")
    }
  });

  await controller.hydrateAuthState();

  assert.equal(authState.current.authenticated, true);
  assert.deepEqual(calls, ["render-auth", "bootstrap", "start-services", "apply:1", "hydrate-batch"]);
});

async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
}
