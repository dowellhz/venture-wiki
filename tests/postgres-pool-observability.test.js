"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresPoolObservability, classifyPostgresFailure } = require("../storage/postgres/postgres-pool-observability.js");

test("pool observability separates acquisition wait from query cost and never records SQL or parameters", async () => {
  let time = 0;
  const observer = createPostgresPoolObservability({ now: () => time, maxTemplates: 1 });
  const client = { query: async () => { time += 100; return { rows: [] }; } };
  const pool = { totalCount: 4, idleCount: 0, waitingCount: 3, options: { max: 4 },
    connect: async () => { time += 500; return client; } };
  const connected = await observer.connect(pool);
  await observer.instrumentClient(connected).query("SELECT secret FROM private_table WHERE token = $1", ["password"]);
  await observer.query(client, "SELECT another_query", []);
  const result = observer.snapshot(pool);
  assert.equal(result.acquisition.meanMs, 500);
  assert.equal(result.queries.meanMs, 100);
  assert.equal(result.pool.waiting, 3);
  assert.equal(Object.keys(result.templates).length, 2);
  assert.doesNotMatch(JSON.stringify(result), /secret|password|SELECT|private_table/);
});

test("pool observability classifies restart, acquisition timeout, cancellation and lock errors", async () => {
  const observer = createPostgresPoolObservability();
  const error = new Error("timeout exceeded when trying to connect");
  await assert.rejects(observer.connect({ connect: async () => { throw error; } }), (value) => value === error);
  assert.equal(observer.snapshot().errors.acquire_timeout, 1);
  assert.equal(error.postgresFailure, "acquire_timeout");
  const queryError = new Error("query timeout");
  await assert.rejects(observer.query({ query: async () => { throw queryError; } }, "SELECT 1"), queryError);
  assert.equal(queryError.postgresFailure, undefined);
  assert.equal(classifyPostgresFailure({ code: "57P01" }, "query"), "database_unavailable");
  assert.equal(classifyPostgresFailure({ code: "55P03" }, "query"), "lock_unavailable");
  assert.equal(classifyPostgresFailure({ code: "57014" }, "query"), "query_cancelled_or_timeout");
});
