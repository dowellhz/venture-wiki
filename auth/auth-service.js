const { Result } = require("../shared/result.js");
const { createCache } = require("../shared/cache.js");
const { getWikiPublicHostname, matchesHostname } = require("../shared/http-request-origin.js");
const crypto = require("node:crypto");
const { isIP } = require("node:net");

const SESSION_COOKIE = "ew_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISSING_SESSION_CACHE_TTL_MS = 30 * 1000;
const HASH_ITERATIONS = 120000;
const HASH_KEYLEN = 32;
const HASH_DIGEST = "sha256";

function createAuthService({ readAuthState, writeAuthState, mutateAuthState, appendAuditEvent, publicHostname = getWikiPublicHostname() }) {
  const sessions = createCache({ ttlMs: SESSION_TTL_MS, name: "auth.sessions" });
  const revokedSessionKeys = new Set();
  const revokedSessionUsers = new Set();
  const missingSessionKeys = createCache({ ttlMs: MISSING_SESSION_CACHE_TTL_MS, name: "auth.missingSessionKeys" });
  let sessionsLoaded = false;

  async function listUsers() {
    const authState = await readAuthSnapshot();
    const users = normalizeUsers(authState.users);
    return users.map(publicUser);
  }

  async function login({ username, password, req = null }) {
    await loadSessionsFromState();
    const normalizedUsername = normalizeUsername(username);
    const plainPassword = String(password || "");
    if (!normalizedUsername || !plainPassword) return Result.fail("请输入用户名和密码");
    const authState = await readAuthSnapshot();
    const users = normalizeUsers(authState.users);
    const user = users.find((item) => normalizeUsername(item.username) === normalizedUsername && item.enabled !== false);
    if (!user || !(await verifyPassword(plainPassword, user.passwordHash))) {
      await appendAuditEvent?.("auth.login.failed", { actor: normalizedUsername, username: normalizedUsername });
      return Result.fail("用户名或密码错误");
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + SESSION_TTL_MS;
    const key = sessionKey(token);
    missingSessionKeys.delete(key);
    sessions.set(key, { tokenHash: key, username: user.username, role: normalizeUserRole(user.username, user.role), expiresAt });
    try {
      await persistSessions();
    } catch (error) {
      sessions.delete(key);
      throw error;
    }
    await appendAuditEvent?.("auth.login.succeeded", { actor: user.username, username: user.username });
    return { ok: true, user: publicUser(user), cookie: buildSessionCookie(token, expiresAt, req, publicHostname) };
  }

  async function logout(req) {
    await loadSessionsFromState();
    const token = readSessionToken(req);
    if (token) {
      const key = sessionKey(token);
      sessions.delete(key);
      missingSessionKeys.delete(key);
      revokedSessionKeys.add(key);
      try {
        await persistSessions();
      } finally {
        revokedSessionKeys.delete(key);
      }
    }
    return { ok: true, cookie: buildExpiredSessionCookies(req, publicHostname) };
  }

  async function currentUser(req) {
    const token = readSessionToken(req);
    if (!token) return null;
    await loadSessionsFromState();
    const key = sessionKey(token);
    if (isMissingSessionCached(key)) return null;
    let session = sessions.get(key);
    if (!session) {
      await loadSessionsFromState({ force: true });
      session = sessions.get(key);
    }
    if (!session || session.expiresAt <= Date.now()) {
      sessions.delete(key);
      rememberMissingSession(key);
      if (session) await persistSessions();
      return null;
    }
    missingSessionKeys.delete(key);
    return { username: session.username, role: normalizeUserRole(session.username, session.role) };
  }

  async function requireAuth(req, res, json) {
    const user = await currentUser(req);
    if (user) return user;
    json(res, { ok: false, error: "未登录" }, 401);
    return null;
  }

  async function createUser(payload = {}, actor = "admin") {
    const username = normalizeUsername(payload.username);
    const password = String(payload.password || "");
    if (!username) return Result.fail("请输入用户名");
    if (username.toLowerCase() === "admin" && username !== "admin") {
      return Result.fail("管理员用户名必须为 admin");
    }
    if (password.length < 6) return Result.fail("密码至少 6 位");
    const role = normalizeCreatableUserRole(payload.role);
    const user = createUserRecord({ username, password, role });
    const persisted = await mutateAuthSnapshot((authState) => {
      const users = normalizeUsers(authState.users);
      if (users.some((item) => normalizeUsername(item.username).toLowerCase() === username.toLowerCase())) {
        return Result.fail("用户已存在");
      }
      return { ...authState, users: [...users, user] };
    });
    if (persisted?.ok === false) return persisted;
    await appendAuditEvent?.("auth.user.created", { actor, username, role: user.role });
    return { ok: true, users: normalizeUsers(persisted.users).map(publicUser) };
  }

  async function updatePassword(payload = {}, actor = "admin") {
    const username = normalizeUsername(payload.username);
    const password = String(payload.password || "");
    if (!username) return Result.fail("请输入用户名");
    if (password.length < 6) return Result.fail("密码至少 6 位");
    const passwordHash = hashPassword(password);
    const updatedAt = new Date().toISOString();
    const persisted = await mutateAuthSnapshot((authState) => {
      const users = normalizeUsers(authState.users);
      let changed = false;
      const nextUsers = users.map((user) => {
        if (normalizeUsername(user.username) !== username) return user;
        changed = true;
        return { ...user, passwordHash, updatedAt };
      });
      if (!changed) return Result.fail("用户不存在");
      return { ...authState, users: nextUsers };
    });
    if (persisted?.ok === false) return persisted;
    await appendAuditEvent?.("auth.user.password.updated", { actor, username });
    return { ok: true, users: normalizeUsers(persisted.users).map(publicUser) };
  }

  async function deleteUser(payload = {}, actor = "admin") {
    const username = normalizeUsername(payload.username);
    if (!username) return Result.fail("请输入用户名");
    if (username === "admin") return Result.fail("默认管理员不能删除");
    revokedSessionUsers.add(username);
    try {
      const persisted = await mutateAuthSnapshot((authState) => {
        const users = normalizeUsers(authState.users);
        const nextUsers = users.filter((user) => normalizeUsername(user.username) !== username);
        if (nextUsers.length === users.length) return Result.fail("用户不存在");
        return {
          ...authState,
          users: nextUsers,
          authSessions: normalizeSessions(authState.authSessions)
            .filter((session) => normalizeUsername(session.username) !== username)
        };
      });
      if (persisted?.ok === false) return persisted;
      for (const [token, session] of sessions.entries()) {
        if (normalizeUsername(session.username) === username) sessions.delete(token);
      }
      await appendAuditEvent?.("auth.user.deleted", { actor, username });
      return { ok: true, users: normalizeUsers(persisted.users).map(publicUser) };
    } finally {
      revokedSessionUsers.delete(username);
    }
  }

  async function loadSessionsFromState(options = {}) {
    if (sessionsLoaded && !options.force) return;
    sessionsLoaded = true;
    const authState = await readAuthSnapshot();
    const now = Date.now();
    if (options.force) {
      for (const [key, session] of sessions.entries()) {
        if (session.expiresAt <= now) sessions.delete(key);
      }
    } else {
      sessions.clear();
    }
    for (const session of normalizeSessions(authState.authSessions)) {
      if (session.expiresAt > now) {
        sessions.set(session.tokenHash, session);
        missingSessionKeys.delete(session.tokenHash);
      }
    }
    if ((authState.authSessions || []).length !== sessions.size) await persistSessions();
  }

  async function persistSessions() {
    const persisted = await mutateAuthSnapshot((authState) => {
      const now = Date.now();
      const mergedSessions = new Map();
      for (const session of normalizeSessions(authState.authSessions)) {
        if (isPersistableSession(session, now)) mergedSessions.set(session.tokenHash, session);
      }
      for (const session of sessions.values()) {
        if (isPersistableSession(session, now)) mergedSessions.set(session.tokenHash, session);
      }
      const authSessions = Array.from(mergedSessions.values())
        .filter((session) => session.expiresAt > now)
        .map((session) => ({
          tokenHash: session.tokenHash,
          username: session.username,
          role: normalizeUserRole(session.username, session.role),
          expiresAt: session.expiresAt
        }));
      return { ...authState, authSessions };
    });
    throwOnAuthMutationFailure(persisted);
    const authSessions = normalizeSessions(persisted.authSessions);
    sessions.clear();
    for (const session of authSessions) sessions.set(session.tokenHash, session);
  }

  async function readAuthSnapshot() {
    if (readAuthState) return normalizeAuthState(await readAuthState());
    return { users: [], authSessions: [] };
  }

  async function writeAuthSnapshot(authState) {
    const nextAuthState = normalizeAuthState(authState);
    if (writeAuthState) return (await writeAuthState(nextAuthState)) || nextAuthState;
    return nextAuthState;
  }

  async function mutateAuthSnapshot(mutator) {
    if (mutateAuthState) {
      return mutateAuthState(async (state) => {
        const current = normalizeAuthState(state);
        const next = await mutator(current);
        return next?.ok === false ? next : normalizeAuthState(next);
      });
    }
    const current = await readAuthSnapshot();
    const next = await mutator(current);
    if (next?.ok === false) return next;
    return writeAuthSnapshot(next);
  }

  function isPersistableSession(session, now) {
    return session
      && session.expiresAt > now
      && !revokedSessionKeys.has(session.tokenHash)
      && !revokedSessionUsers.has(normalizeUsername(session.username));
  }

  function isMissingSessionCached(key) {
    return missingSessionKeys.has(key);
  }

  function rememberMissingSession(key) {
    if (!key) return;
    missingSessionKeys.set(key, true);
  }

  return { listUsers, login, logout, currentUser, requireAuth, createUser, updatePassword, deleteUser };
}

function createUserRecord({ username, password, role = "user" }) {
  const now = new Date().toISOString();
  return {
    username: normalizeUsername(username),
    role: normalizeUserRole(username, role),
    enabled: true,
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.pbkdf2Sync(String(password), salt, HASH_ITERATIONS, HASH_KEYLEN, HASH_DIGEST).toString("base64url");
  return `pbkdf2$${HASH_DIGEST}$${HASH_ITERATIONS}$${salt}$${hash}`;
}

async function verifyPassword(password, encoded) {
  const parts = String(encoded || "").split("$");
  if (parts.length !== 5 || parts[0] !== "pbkdf2") return false;
  const [, digest, iterationsText, salt, expected] = parts;
  const iterations = Number(iterationsText);
  if (!Number.isFinite(iterations) || !salt || !expected) return false;
  const actual = await pbkdf2Async(String(password), salt, iterations, HASH_KEYLEN, digest);
  return timingSafeEqual(actual, expected);
}

function pbkdf2Async(password, salt, iterations, keylen, digest) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, iterations, keylen, digest, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derivedKey.toString("base64url"));
    });
  });
}

function timingSafeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function normalizeUsers(users) {
  return Array.isArray(users) ? users.filter((user) => user && typeof user === "object" && user.username && user.passwordHash) : [];
}

function normalizeSessions(authSessions) {
  return Array.isArray(authSessions)
    ? authSessions
      .filter((session) => session && typeof session === "object" && session.tokenHash && session.username)
      .map((session) => ({
        tokenHash: String(session.tokenHash),
        username: normalizeUsername(session.username),
        role: normalizeUserRole(session.username, session.role),
        expiresAt: Number(session.expiresAt || 0)
      }))
      .filter((session) => session.tokenHash && session.username && Number.isFinite(session.expiresAt))
    : [];
}

function normalizeAuthState(state) {
  return {
    users: normalizeUsers(state?.users),
    authSessions: normalizeSessions(state?.authSessions),
    revision: Math.max(0, Number(state?.revision) || 0)
  };
}

function throwOnAuthMutationFailure(result) {
  if (result?.ok !== false) return;
  const error = new Error(result.error || "auth state mutation failed");
  error.code = result.code || "auth_state_mutation_failed";
  throw error;
}

function publicUser(user) {
  return {
    username: user.username,
    role: normalizeUserRole(user.username, user.role),
    enabled: user.enabled !== false,
    createdAt: user.createdAt || "",
    updatedAt: user.updatedAt || ""
  };
}

function normalizeUserRole(username, role) {
  if (normalizeUsername(username) === "admin") return "admin";
  return String(role || "").trim().toLowerCase() === "smoke" ? "smoke" : "user";
}

function normalizeCreatableUserRole(role) {
  return String(role || "").trim().toLowerCase() === "smoke" ? "smoke" : "user";
}

function normalizeUsername(value) {
  return String(value || "").trim();
}

function readSessionToken(req) {
  const cookie = String(req?.headers?.cookie || "");
  const match = cookie.split(";").map((item) => item.trim()).find((item) => item.startsWith(`${SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)) : "";
}

function sessionKey(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("base64url");
}

function buildSessionCookie(token, expiresAt, req, publicHostname) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${sessionCookieAttributes(req, {
    maxAge,
    expires: new Date(expiresAt).toUTCString(),
    publicHostname
  }).join("; ")}`;
}

function buildExpiredSessionCookies(req, publicHostname) {
  const base = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  const cookies = [`${base}${secure}`];
  const domain = sessionCookieDomain(req, publicHostname);
  if (domain) cookies.push(`${base}; Domain=${domain}${secure}`);
  return cookies;
}

function sessionCookieAttributes(req = null, { maxAge, expires, publicHostname = "" } = {}) {
  const attrs = ["Path=/", "HttpOnly", "SameSite=Lax"];
  if (Number.isFinite(maxAge)) attrs.push(`Max-Age=${maxAge}`);
  if (expires) attrs.push(`Expires=${expires}`);
  const domain = sessionCookieDomain(req, publicHostname);
  if (domain) attrs.push(`Domain=${domain}`);
  if (isHttpsRequest(req)) attrs.push("Secure");
  return attrs;
}

function sessionCookieDomain(req, publicHostname) {
  if (!publicHostname.includes(".") || isIP(publicHostname)) return "";
  const host = String(req?.headers?.["x-forwarded-host"] || req?.headers?.host || "")
    .split(",")[0]
    .trim()
    .replace(/:\d+$/, "")
    .toLowerCase();
  if (matchesHostname(host, publicHostname)) return `.${publicHostname}`;
  return "";
}

function isHttpsRequest(req = null) {
  const proto = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const cfVisitor = String(req?.headers?.["cf-visitor"] || "").toLowerCase();
  return proto === "https" || cfVisitor.includes('"scheme":"https"');
}

module.exports = {
  createAuthService,
  __test__: {
    sessionCookieAttributes,
    isHttpsRequest
  }
};
