"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { randomBytes } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuthService } = require("../auth/auth-service.js");

const password = randomBytes(24).toString("hex");

test("first initialization creates only a usable admin, refuses any second initialization", async () => {
  const { initializeAdmin } = await import("../scripts/init-admin.mjs");
  let state = null;
  const store = {
    ensureSchema: async () => true,
    readAuthState: async () => state,
    writeAuthState: async (next, options) => {
      assert.equal(options.expectedRevision, 0);
      state = { ...next, revision: 1 };
      return Result.ok(state);
    }
  };
  const result = await initializeAdmin({ store, password });
  assert.deepEqual(result, { ok: true, username: "admin" });
  assert.equal(state.users.length, 1);
  assert.equal(state.users[0].role, "admin");
  assert.equal(JSON.stringify(state).includes(password), false);
  await assert.rejects(initializeAdmin({ store, password }), { code: "auth_already_initialized" });
  const auth = createAuthService({
    readAuthState: store.readAuthState,
    writeAuthState: async next => next,
    appendAuditEvent: async () => {}
  });
  assert.equal((await auth.login({ username: "admin", password })).ok, true);
});

test("a concurrent account creation blocks the retry, even for a different user", async () => {
  const { initializeAdmin } = await import("../scripts/init-admin.mjs");
  let attempts = 0;
  const store = {
    ensureSchema: async () => true,
    readAuthState: async () => attempts ? { users: [{ username: "existing" }], revision: 2 } : null,
    writeAuthState: async () => {
      attempts += 1;
      return Result.fail("conflict", { code: "auth_revision_conflict" });
    }
  };
  await assert.rejects(initializeAdmin({ store, password }), { code: "auth_already_initialized" });
  assert.equal(attempts, 1);
});

test("password input stays off the command line and rejects extra lines", async () => {
  const { readPassword } = await import("../scripts/init-admin.mjs");
  assert.equal(await readPassword(Readable.from([password, "\r\n"])), password);
  await assert.rejects(readPassword({ isTTY: true }), /stdin/);
  await assert.rejects(readPassword(Readable.from(["first\nsecond"])), /one password/);
});
