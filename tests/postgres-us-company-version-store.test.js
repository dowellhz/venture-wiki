"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresUsCompanyVersionStore } = require("../storage/postgres/us-company/postgres-us-company-version-store.js");

test("page timeline omits version bodies at the database while full history still retrieves them", async () => {
  const queries = [];
  const store = createPostgresUsCompanyVersionStore({ query: async (sql, params) => {
    queries.push({ sql, params });
    return { rows: [{ id: "v", version_no: 2, reason: "published" }] };
  } });
  const page = await store.readUsCompanyVersions("c", { metadataOnly: true });
  await store.readUsCompanyVersions("c");
  await store.getUsCompanyVersion("v");
  assert.equal(page[0].versionNo, 2);
  assert.equal(page[0].reason, "published");
  assert.deepEqual(queries[0].params, ["c", 20, 0]);
  assert.doesNotMatch(queries[0].sql, /snapshot|diff/);
  for (const { sql } of queries.slice(1)) assert.match(sql, /snapshot, diff/);
});
