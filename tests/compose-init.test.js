"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");

test("Compose only generates a password for an empty store and never resets accounts", async () => {
  const { initializeCompose } = await import("../scripts/compose-init.mjs");
  const sequence = [];
  let state = { users: [], authSessions: [] };
  const deps = {
    store: { readAuthState: async () => state },
    loadOrCreatePassword: async () => { sequence.push("persist"); return "generated"; },
    initialize: async ({ password }) => { assert.equal(password, "generated"); sequence.push("create"); }
  };
  await initializeCompose(deps);
  for (state of [{ users: [{}] }, { authSessions: [{}] }]) await initializeCompose(deps);
  assert.deepEqual(sequence, ["persist", "create"]);
  await assert.rejects(initializeCompose({ ...deps, store: {
    readAuthState: async () => { throw new Error("offline"); }
  } }), /offline/);
  assert.equal(sequence.length, 2);
});
