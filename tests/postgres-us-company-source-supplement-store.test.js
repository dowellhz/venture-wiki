"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresUsCompanySourceSupplementStore } = require("../storage/postgres/us-company/postgres-us-company-source-supplement-store.js");

test("concurrent source supplement preserves the newer company and leaves generated draft available", async () => {
  const queries = [];
  const client = { query: async (sql) => {
    queries.push(sql);
    return { rows: sql.includes("FOR UPDATE") ? [{ updated_at: "2026-09-07T02:00:00Z" }] : [] };
  } };
  const store = createPostgresUsCompanySourceSupplementStore({ withClient: async (run) => run(client),
    upsertUsCompanyRecordWithQuery: () => assert.fail("must not overwrite a newer company"),
    stableHash: () => "hash", dateOrNull: (value) => value });
  const result = await store.commitUsCompanySourceSupplement({ company: { id: "c1" },
    meta: { expectedUpdatedAt: "2026-09-07T01:00:00Z" } });
  assert.equal(result.code, "company_version_conflict");
  assert.equal(result.ok, false);
  assert.equal(queries.some((sql) => sql.includes("INSERT")), false);
});
