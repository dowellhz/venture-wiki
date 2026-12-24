"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  attachPostgresPoolErrorHandler,
  createPostgresWikiPoolLifecycle
} = require("../storage/postgres/postgres-wiki-pool-lifecycle.js");

test("postgres pool lifecycle reports local readiness without a configured database", async () => {
  const lifecycle = createPostgresWikiPoolLifecycle({ databaseUrl: "" });

  const result = await lifecycle.checkReadiness();

  assert.deepEqual({
    ok: result.ok,
    mode: result.mode,
    databaseConfigured: result.databaseConfigured
  }, {
    ok: true,
    mode: "local",
    databaseConfigured: false
  });
});

test("postgres pool lifecycle handles idle client errors through the logger boundary", () => {
  const pool = new EventEmitter();
  const errors = [];
  attachPostgresPoolErrorHandler(pool, {
    logger: { error: (...args) => errors.push(args) }
  });

  const error = new Error("database restarted");
  pool.emit("error", error);

  assert.equal(errors.length, 1);
  assert.equal(errors[0][0], "idle client error");
  assert.deepEqual(errors[0][1], {
    code: "",
    severity: "",
    message: "database restarted"
  });
});

test("concurrent cold queries share one schema check and release every acquired connection", async () => {
 let checks = 0, releases = 0;
 let ready;
 const barrier = new Promise(resolve => { ready = resolve; });
 const pool = { query: async () => ({}), connect: async () => ({ query: async () => ({ rows: [] }), release: () => { releases += 1; } }), end: async () => {} };
 const lifecycle = createPostgresWikiPoolLifecycle({ databaseUrl: "postgres://mock", createPool: () => pool,
   createSchemaReadiness: () => ({ check: async () => { checks += 1; await barrier; return { ok: true }; } }) });
 const calls = Array.from({ length: 40 }, () => lifecycle.query("SELECT 1"));
 await new Promise(resolve => setImmediate(resolve));
 assert.equal(checks, 1);
 ready(); await Promise.all(calls);
 assert.equal(releases, 40);
 await lifecycle.query("SELECT 1"); assert.equal(checks, 1);
 await lifecycle.close();
});
test("failed schema connection check can retry without suggesting an unrelated migration", async () => {
 let checks = 0;
 const pool = { query: async () => ({}), end: async () => {} };
 const lifecycle = createPostgresWikiPoolLifecycle({ databaseUrl: "postgres://mock", createPool: () => pool,
   createSchemaReadiness: () => ({ check: async () => ++checks === 1 ? { ok: false, error: "timeout exceeded when trying to connect" } : { ok: true } }) });
 await assert.rejects(lifecycle.ensureSchema(), error => /timeout/.test(error.message) && !/migrate/.test(error.message));
 assert.equal(await lifecycle.ensureSchema(), true); assert.equal(checks, 2);
 await lifecycle.close();
});
