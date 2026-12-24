const assert = require("node:assert/strict");
const test = require("node:test");
const { createAuthService, __test__ } = require("../auth/auth-service");

test("auth sessions are merged so concurrent logins stay valid", async () => {
  let authState = {};
  const readAuthState = async () => JSON.parse(JSON.stringify(authState));
  const writeAuthState = async (nextState) => {
    authState = JSON.parse(JSON.stringify(nextState));
    return authState;
  };
  const appendAuditEvent = async () => {};

  const first = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });
  const second = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });
  await first.createUser({ username: "admin", password: "admin-secret" });
  await first.createUser({ username: "alice", password: "secret1" });

  const adminLogin = await first.login({ username: "admin", password: "admin-secret" });
  const aliceLogin = await second.login({ username: "alice", password: "secret1" });

  assert.equal(adminLogin.ok, true);
  assert.equal(aliceLogin.ok, true);
  assert.equal(authState.authSessions.length, 2);

  assert.equal((await first.currentUser(requestWithCookie(adminLogin.cookie))).username, "admin");
  assert.equal((await first.currentUser(requestWithCookie(aliceLogin.cookie))).username, "alice");
});

test("logout removes only the current browser session", async () => {
  let authState = {};
  const readAuthState = async () => JSON.parse(JSON.stringify(authState));
  const writeAuthState = async (nextState) => {
    authState = JSON.parse(JSON.stringify(nextState));
    return authState;
  };
  const appendAuditEvent = async () => {};

  const auth = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });
  await auth.createUser({ username: "admin", password: "admin-secret" });
  const firstLogin = await auth.login({ username: "admin", password: "admin-secret" });
  const secondLogin = await auth.login({ username: "admin", password: "admin-secret" });

  assert.equal(authState.authSessions.length, 2);
  await auth.logout(requestWithCookie(firstLogin.cookie));

  assert.equal(await auth.currentUser(requestWithCookie(firstLogin.cookie)), null);
  assert.equal((await auth.currentUser(requestWithCookie(secondLogin.cookie))).username, "admin");
});

test("auth service can use dedicated auth state without full state reads", async () => {
  let authState = {};
  const readAuthState = async () => JSON.parse(JSON.stringify(authState));
  const writeAuthState = async (nextState) => {
    authState = JSON.parse(JSON.stringify(nextState));
    return authState;
  };
  const appendAuditEvent = async () => {};

  const auth = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });
  await auth.createUser({ username: "admin", password: "admin-secret" });
  await auth.createUser({ username: "alice", password: "secret1" });
  const login = await auth.login({ username: "alice", password: "secret1" });

  assert.equal(login.ok, true);
  assert.equal(authState.users.length, 2);
  assert.equal(authState.authSessions.length, 1);
});

test("auth service routes user and session writes through the atomic mutation port", async () => {
  let authState = { users: [], authSessions: [], revision: 1 };
  let mutationCount = 0;
  const auth = createAuthService({
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async () => {
      throw new Error("direct auth snapshot writes are not allowed");
    },
    mutateAuthState: async (mutator) => {
      mutationCount += 1;
      const next = await mutator(structuredClone(authState));
      if (next?.ok === false) return next;
      authState = { ...structuredClone(next), revision: authState.revision + 1 };
      return structuredClone(authState);
    }
  });

  assert.equal((await auth.createUser({ username: "admin", password: "admin-secret" })).ok, true);
  assert.equal((await auth.login({ username: "admin", password: "admin-secret" })).ok, true);
  assert.equal(mutationCount, 2);
  assert.equal(authState.users.length, 1);
  assert.equal(authState.authSessions.length, 1);
});

test("login does not create a default admin when auth users are empty", async () => {
  let authState = { users: [], authSessions: [] };
  let writeCount = 0;
  const readAuthState = async () => JSON.parse(JSON.stringify(authState));
  const writeAuthState = async (nextState) => {
    writeCount += 1;
    authState = JSON.parse(JSON.stringify(nextState));
    return authState;
  };
  const appendAuditEvent = async () => {};
  const auth = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });

  const login = await auth.login({ username: "admin", password: "admin-secret" });

  assert.equal(login.ok, false);
  assert.equal(login.error, "用户名或密码错误");
  assert.deepEqual(authState.users, []);
  assert.equal(writeCount, 0);
});

test("session cookies use Secure only for real HTTPS requests", () => {
  const plainAttrs = __test__.sessionCookieAttributes({
    headers: { host: "wiki.example" }
  }, { maxAge: 60, publicHostname: "wiki.example" });
  const secureAttrs = __test__.sessionCookieAttributes({
    headers: { host: "wiki.example", "x-forwarded-proto": "https" }
  }, { maxAge: 60, publicHostname: "wiki.example" });

  assert.equal(plainAttrs.includes("Secure"), false);
  assert.equal(plainAttrs.includes("Domain=.wiki.example"), true);
  assert.equal(secureAttrs.includes("Secure"), true);
});

test("currentUser avoids repeated forced reloads for the same missing session", async () => {
  let readCount = 0;
  const readAuthState = async () => {
    readCount += 1;
    return { users: [], authSessions: [] };
  };
  const writeAuthState = async (nextState) => nextState;
  const appendAuditEvent = async () => {};
  const auth = createAuthService({ readAuthState, writeAuthState, appendAuditEvent });
  const req = { headers: { cookie: "ew_session=missing-token" } };

  assert.equal(await auth.currentUser(req), null);
  assert.equal(await auth.currentUser(req), null);
  assert.equal(readCount, 2);
});

test("auth service validates user administration and password changes", async () => {
  let authState = { users: null, authSessions: null };
  const audits = [];
  const auth = createAuthService({
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async (next) => { authState = structuredClone(next); },
    appendAuditEvent: async (...args) => audits.push(args)
  });
  assert.deepEqual(await auth.listUsers(), []);
  assert.equal((await auth.createUser({ username: "", password: "secret" })).error, "请输入用户名");
  assert.equal((await auth.createUser({ username: "alice", password: "123" })).error, "密码至少 6 位");
  assert.equal((await auth.createUser({ username: " alice ", password: "secret1" }, "root")).ok, true);
  assert.equal((await auth.createUser({ username: "alice", password: "secret2" })).error, "用户已存在");
  assert.equal((await auth.createUser({ username: "ALICE", password: "secret2" })).error, "用户已存在");
  assert.equal((await auth.createUser({ username: "Admin", password: "secret2" })).error, "管理员用户名必须为 admin");
  assert.equal((await auth.updatePassword({ username: "", password: "secret" })).error, "请输入用户名");
  assert.equal((await auth.updatePassword({ username: "alice", password: "123" })).error, "密码至少 6 位");
  assert.equal((await auth.updatePassword({ username: "missing", password: "secret2" })).error, "用户不存在");
  assert.equal((await auth.updatePassword({ username: "alice", password: "secret2" }, "root")).ok, true);
  assert.equal((await auth.login({ username: "alice", password: "secret1" })).ok, false);
  assert.equal((await auth.login({ username: "alice", password: "secret2" })).ok, true);
  assert.equal(audits.some(([type]) => type === "auth.user.password.updated"), true);
});

test("auth service preserves the dedicated smoke role without allowing arbitrary admin creation", async () => {
  let authState = {};
  const auth = createAuthService({
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async (next) => { authState = structuredClone(next); }
  });

  await auth.createUser({ username: "smoke-e2e", password: "secret1", role: "smoke" });
  await auth.createUser({ username: "not-admin", password: "secret2", role: "admin" });

  assert.equal((await auth.login({ username: "smoke-e2e", password: "secret1" })).user.role, "smoke");
  assert.equal((await auth.login({ username: "not-admin", password: "secret2" })).user.role, "user");
});

test("auth service validates deletion and revokes deleted user sessions", async () => {
  let authState = {};
  const auth = createAuthService({
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async (next) => { authState = structuredClone(next); }
  });
  await auth.createUser({ username: "admin", password: "admin-secret" });
  await auth.createUser({ username: "alice", password: "secret1" });
  const login = await auth.login({ username: "alice", password: "secret1" });
  assert.equal((await auth.deleteUser({ username: "" })).error, "请输入用户名");
  assert.equal((await auth.deleteUser({ username: "admin" })).error, "默认管理员不能删除");
  assert.equal((await auth.deleteUser({ username: "missing" })).error, "用户不存在");
  assert.equal((await auth.deleteUser({ username: "alice" })).ok, true);
  assert.equal(await auth.currentUser(requestWithCookie(login.cookie)), null);
  assert.equal(authState.authSessions.length, 0);
});

test("auth service covers anonymous guards, disabled users and empty logout", async () => {
  let authState = { users: [{ username: "disabled", enabled: false, passwordHash: "invalid" }], authSessions: [] };
  const auth = createAuthService({
    publicHostname: "wiki.example",
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async (next) => { authState = structuredClone(next); }
  });
  assert.equal((await auth.login({ username: "", password: "" })).error, "请输入用户名和密码");
  assert.equal((await auth.login({ username: "disabled", password: "secret" })).error, "用户名或密码错误");
  assert.equal(await auth.currentUser({ headers: {} }), null);
  const responses = [];
  assert.equal(await auth.requireAuth({ headers: {} }, {}, (_res, body, status) => responses.push({ body, status })), null);
  assert.deepEqual(responses, [{ body: { ok: false, error: "未登录" }, status: 401 }]);
  const logout = await auth.logout({ headers: { host: "sub.wiki.example", "cf-visitor": '{"scheme":"https"}' } });
  assert.equal(logout.ok, true);
  assert.equal(logout.cookie.length, 2);
  assert.equal(logout.cookie.every((cookie) => cookie.includes("Secure")), true);
});

test("auth service drops expired and malformed persisted sessions", async () => {
  const crypto = require("node:crypto");
  const token = "expired-token";
  const tokenHash = crypto.createHash("sha256").update(token).digest("base64url");
  let authState = {
    users: [{ username: "bad" }, null],
    authSessions: [
      { tokenHash, username: "alice", role: "admin", expiresAt: Date.now() - 1000 },
      { tokenHash: "future", username: "bob", role: "admin", expiresAt: Date.now() + 60000 },
      { tokenHash: "", username: "bad", expiresAt: "bad" },
      null
    ]
  };
  const auth = createAuthService({
    readAuthState: async () => structuredClone(authState),
    writeAuthState: async (next) => { authState = structuredClone(next); }
  });
  assert.equal(await auth.currentUser({ headers: { cookie: `other=1; ew_session=${token}` } }), null);
  assert.equal(authState.authSessions.length, 1);
  assert.equal(authState.authSessions[0].username, "bob");
  assert.equal(authState.authSessions[0].role, "user");
});

test("auth cookie helpers cover proxy, domain and optional attributes", () => {
  assert.equal(__test__.isHttpsRequest({ headers: { "x-forwarded-proto": "http,https" } }), false);
  assert.equal(__test__.isHttpsRequest({ headers: { "cf-visitor": '{"scheme":"https"}' } }), true);
  assert.equal(__test__.isHttpsRequest(), false);
  assert.deepEqual(__test__.sessionCookieAttributes({ headers: { host: "localhost:1234" } }), ["Path=/", "HttpOnly", "SameSite=Lax"]);
  const attrs = __test__.sessionCookieAttributes({ headers: { "x-forwarded-host": "app.wiki.example:443, proxy", "x-forwarded-proto": "https" } }, { maxAge: 0, expires: "date", publicHostname: "wiki.example" });
  assert.equal(attrs.includes("Max-Age=0"), true);
  assert.equal(attrs.includes("Expires=date"), true);
  assert.equal(attrs.includes("Domain=.wiki.example"), true);
});

function requestWithCookie(setCookieHeader) {
  return { headers: { cookie: String(setCookieHeader || "").split(";")[0] } };
}
