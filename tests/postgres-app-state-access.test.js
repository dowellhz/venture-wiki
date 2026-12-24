"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresAppStateStore } = require("../storage/postgres/postgres-app-state-access.js");

test("generic app-state writes cannot overwrite radar projections or migration receipts", async () => {
  const store = createPostgresAppStateStore({ query: () => assert.fail("forbidden write must not reach SQL") });
  for (const key of ["financingRadar", "financingRadarCandidates", "financingRadarRuns",
    "financingRadarLegacyMigration:v1", "financingRadarLegacySnapshot:v1"]) {
    for (const input of [key, ` ${key} `]) {
      const result = await store.writeAppStateValue(input, {});
      assert.equal(result.ok, false);
      assert.equal(result.code, "RADAR_APP_STATE_WRITE_FORBIDDEN");
      assert.equal(result.key, key);
    }
  }
});

test("generic app-state access keeps inspection and unrelated settings available", async () => {
  const queries = [];
  const store = createPostgresAppStateStore({ stableHash: () => "hash", query: async (sql, params) => {
    queries.push({ sql, params });
    return { rows: [{ data: { status: "completed" } }] };
  } });
  assert.deepEqual(await store.readAppStateValue("financingRadarLegacyMigration:v1"), { status: "completed" });
  assert.equal((await store.writeAppStateValue("lintConfig", { enabled: true })).ok, true);
  assert.equal(queries.length, 2);
  assert.match(queries[0].sql, /SELECT/);
  assert.match(queries[1].sql, /INSERT/);
  assert.equal(queries[1].params[0], "lintConfig");
});
