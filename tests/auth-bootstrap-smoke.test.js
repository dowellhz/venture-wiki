"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("auth bootstrap smoke parses thresholds and flags", async () => {
  const { readOptions } = await import("../scripts/smoke-auth-bootstrap.mjs");

  const options = readOptions([
    "--url", "http://example.test/",
    "--username", "Admin",
    "--password", "secret",
    "--min-entries", "10",
    "--min-sources", "3",
    "--skip-unauthenticated"
  ], {});

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.username, "Admin");
  assert.equal(options.password, "secret");
  assert.equal(options.minEntries, 10);
  assert.equal(options.minSources, 3);
  assert.equal(options.checkUnauthenticated, false);
});

test("auth bootstrap smoke accepts health and unauthenticated bootstrap", async () => {
  const {
    evaluateHealthResponse,
    evaluateUnauthenticatedBootstrapResponse
  } = await import("../scripts/smoke-auth-bootstrap.mjs");

  const health = evaluateHealthResponse({
    status: 200,
    headers: { "cache-control": "no-store, max-age=0" },
    payload: { ok: true, time: "2026-07-08T00:00:00.000Z" }
  });
  const bootstrap = evaluateUnauthenticatedBootstrapResponse({
    status: 200,
    payload: { ok: true, authenticated: false, user: null }
  });

  assert.equal(health.ok, true);
  assert.equal(bootstrap.ok, true);
});

test("auth bootstrap smoke accepts authenticated bootstrap and matching core state", async () => {
  const {
    evaluateLoginResponse,
    evaluateAuthenticatedBootstrapResponse,
    evaluateCoreStateResponse
  } = await import("../scripts/smoke-auth-bootstrap.mjs");
  const options = { username: "admin", minEntries: 1, minSources: 2, minDrafts: 0 };
  const state = coreState({ entries: 2, drafts: 1, sources: 3, pipeline: 4 });
  const loginSample = {
    status: 200,
    payload: { ok: true, user: { username: "admin", role: "admin" } }
  };
  const bootstrapSample = {
    status: 200,
    payload: {
      ok: true,
      authenticated: true,
      user: { username: "admin", role: "admin" },
      state,
      serverInfo: { ok: true }
    }
  };
  const coreSample = { status: 200, payload: { state } };

  assert.equal(evaluateLoginResponse(loginSample, options).ok, true);
  assert.equal(evaluateAuthenticatedBootstrapResponse(bootstrapSample, options).ok, true);
  assert.equal(evaluateCoreStateResponse(coreSample, bootstrapSample, options).ok, true);
});

test("auth bootstrap smoke rejects mismatched core counts", async () => {
  const { evaluateCoreStateResponse } = await import("../scripts/smoke-auth-bootstrap.mjs");

  const result = evaluateCoreStateResponse(
    { status: 200, payload: { state: coreState({ entries: 3, drafts: 0, sources: 1, pipeline: 1 }) } },
    { status: 200, payload: { state: coreState({ entries: 2, drafts: 0, sources: 1, pipeline: 1 }) } },
    { minEntries: 1, minSources: 0, minDrafts: 0 }
  );

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /entries count 3 does not match bootstrap 2/.test(failure)));
});

test("auth bootstrap smoke reports missing password before protected checks", async () => {
  const { inspectAuthBootstrap } = await import("../scripts/smoke-auth-bootstrap.mjs");
  const context = fakeContext({
    "GET /api/health": {
      status: 200,
      headers: { "cache-control": "no-store" },
      payload: { ok: true, time: "2026-07-08T00:00:00.000Z" }
    },
    "GET /api/auth/bootstrap": {
      status: 200,
      payload: { ok: true, authenticated: false, user: null }
    }
  });

  const result = await inspectAuthBootstrap(context, {
    username: "admin",
    password: "",
    minEntries: 1,
    minSources: 0,
    minDrafts: 0
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /password is required/.test(failure)));
});

test("auth bootstrap smoke performs login, bootstrap and core requests", async () => {
  const { inspectAuthBootstrap } = await import("../scripts/smoke-auth-bootstrap.mjs");
  const state = coreState({ entries: 2, drafts: 1, sources: 3, pipeline: 4 });
  const context = fakeContext({
    "GET /api/health": {
      status: 200,
      headers: { "cache-control": "no-store" },
      payload: { ok: true, time: "2026-07-08T00:00:00.000Z" }
    },
    "GET /api/auth/bootstrap": [
      { status: 200, payload: { ok: true, authenticated: false, user: null } },
      {
        status: 200,
        payload: {
          ok: true,
          authenticated: true,
          user: { username: "admin" },
          state,
          serverInfo: { ok: true }
        }
      }
    ],
    "POST /api/auth/login": {
      status: 200,
      payload: { ok: true, user: { username: "admin" } }
    },
    "GET /api/state/core": {
      status: 200,
      payload: { state }
    }
  });

  const result = await inspectAuthBootstrap(context, {
    username: "admin",
    password: "secret",
    minEntries: 1,
    minSources: 0,
    minDrafts: 0
  });

  assert.equal(result.ok, true);
  assert.deepEqual(context.calls, [
    "GET /api/health",
    "GET /api/auth/bootstrap",
    "POST /api/auth/login",
    "GET /api/auth/bootstrap",
    "GET /api/state/core"
  ]);
});

function coreState(counts = {}) {
  const entries = Array.from({ length: counts.entries || 0 }, (_, index) => ({
    id: `entry_${index}`,
    title: `公司 ${index}`,
    type: "公司"
  }));
  const drafts = Array.from({ length: counts.drafts || 0 }, (_, index) => ({
    id: `draft_${index}`,
    title: `草稿 ${index}`,
    type: "公司"
  }));
  return {
    __core: true,
    entries,
    drafts,
    sources: [],
    pipeline: [],
    counts: {
      entries: counts.entries || 0,
      drafts: counts.drafts || 0,
      sources: counts.sources || 0,
      pipeline: counts.pipeline || 0
    }
  };
}

function fakeContext(routes = {}) {
  const calls = [];
  return {
    calls,
    get: async (route) => respond("GET", route),
    post: async (route) => respond("POST", route),
    async dispose() {},
  };

  function respond(method, route) {
    const key = `${method} ${route}`;
    calls.push(key);
    const configured = routes[key];
    const value = Array.isArray(configured) ? configured.shift() : configured;
    return fakeResponse(value || { status: 404, payload: { ok: false } });
  }
}

function fakeResponse({ status = 200, headers = {}, payload = {} } = {}) {
  return {
    status: () => status,
    ok: () => status >= 200 && status < 300,
    headers: () => headers,
    text: async () => JSON.stringify(payload)
  };
}
