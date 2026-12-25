"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { configureApiPoolDefaults } = require("../server/server-runtime-config.js");

function defaults(env) {
  const applied = {};
  configureApiPoolDefaults({ env, ensureDefault: (key, value) => { applied[key] = value; } });
  return applied;
}

test("API startup scopes its connection limit to wiki reads and leaves acquisition timeouts unchanged", () => {
  assert.deepEqual(defaults({}), {
    POSTGRES_WIKI_POOL_MAX: "6",
    POSTGRES_POOL_IDLE_TIMEOUT_MS: "120000"
  });
});

test("API startup respects both shared and wiki-specific deployment settings", () => {
  for (const key of ["POSTGRES_WIKI_POOL_MAX", "POSTGRES_POOL_MAX"]) {
    assert.deepEqual(defaults({ [key]: "3", POSTGRES_POOL_IDLE_TIMEOUT_MS: "45000" }), {});
    assert.deepEqual(defaults({ [key]: "3" }), { POSTGRES_POOL_IDLE_TIMEOUT_MS: "120000" });
  }
  assert.deepEqual(defaults({ POSTGRES_POOL_IDLE_TIMEOUT_MS: "60000" }), { POSTGRES_WIKI_POOL_MAX: "6" });
});
