"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresAuthStateStore
} = require("../storage/postgres/control-plane/postgres-auth-state-store.js");

test("postgres auth state store reads a dedicated revisioned snapshot", async () => {
  const store = createPostgresAuthStateStore({
    query: async (sql, params) => {
      assert.match(sql, /FROM wiki_auth_state/);
      assert.deepEqual(params, ["default"]);
      return { rows: [{
        users: [{ username: "admin" }],
        auth_sessions: [{ tokenHash: "session-1" }],
        revision: "5",
        updated_at: "2026-10-06T02:03:04.000Z"
      }] };
    }
  });

  assert.deepEqual(await store.readAuthState(), {
    users: [{ username: "admin" }],
    authSessions: [{ tokenHash: "session-1" }],
    revision: 5,
    updatedAt: "2026-10-06T02:03:04.000Z"
  });
});

test("postgres auth state store fences creates and updates by expected revision", async () => {
  const calls = [];
  const store = createPostgresAuthStateStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [{
        users: JSON.parse(params[1]),
        auth_sessions: JSON.parse(params[2]),
        revision: "4"
      }] };
    }
  });
  const state = {
    users: [{ username: "admin" }],
    authSessions: [{ tokenHash: "session-1" }]
  };

  const result = await store.writeAuthState(state, { expectedRevision: 3 });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 4);
  assert.deepEqual(calls[0][1], [
    "default",
    JSON.stringify(state.users),
    JSON.stringify(state.authSessions),
    3
  ]);
  assert.match(calls[0][0], /WITH updated AS/);
  assert.match(calls[0][0], /UPDATE wiki_auth_state/);
  assert.match(calls[0][0], /WHERE state_key = \$1\s+AND revision = \$4/);
  assert.match(calls[0][0], /inserted AS/);
  assert.match(calls[0][0], /WHERE \$4 = 0\s+AND NOT EXISTS/);
  assert.match(calls[0][0], /ON CONFLICT \(state_key\) DO NOTHING/);
});

test("postgres auth state store returns a typed conflict after a lost CAS", async () => {
  const store = createPostgresAuthStateStore({ query: async () => ({ rows: [] }) });

  const result = await store.writeAuthState({}, { expectedRevision: 2 });

  assert.equal(result.ok, false);
  assert.equal(result.code, "auth_revision_conflict");
  assert.match(result.error, /changed concurrently/);
});
