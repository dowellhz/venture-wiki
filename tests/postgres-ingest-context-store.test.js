"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresIngestContextStore
} = require("../storage/postgres/wiki-store/postgres-ingest-context-store.js");
const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");

test("Postgres ingest context fails fast when a required repository dependency is missing", () => {
  assert.throws(() => createPostgresIngestContextStore({
    query: async () => ({ rows: [] }),
    readActiveSourcesByFingerprints: async () => []
  }), /readCompanyDirectoryTaxonomy is required/);
});

test("Postgres wiki store wires the authoritative directory taxonomy reader into ingest context", () => {
  assert.doesNotThrow(() => createPostgresWikiStore({ databaseUrl: "" }));
});

test("Postgres ingest context reads only matching entry, active duplicate sources, taxonomy, and draft count", async () => {
  const queries = [];
  const sourceReads = [];
  const store = createPostgresIngestContextStore({
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (/jsonb_build_object/.test(sql)) {
        return { rows: [{ candidate: { id: "company_1", title: "示例公司", type: "公司", status: "已发布" } }] };
      }
      if (/WHERE id = \$1 LIMIT 1/.test(sql)) {
        return { rows: [{ data: { id: "company_1", title: "示例公司", type: "公司", status: "已发布" } }] };
      }
      if (/COUNT\(\*\)/.test(sql)) return { rows: [{ total: 7 }] };
      throw new Error(`Unexpected query: ${sql}`);
    },
    readCompanyDirectoryTaxonomy: async () => [{ id: "taxonomy" }],
    readActiveSourcesByFingerprints: async (fingerprints, type) => {
      sourceReads.push({ fingerprints, type });
      return [{ id: "source_1", ingestActiveUsageTypes: [type] }];
    }
  });

  const context = await store.readIngestContext({
    companyName: "示例公司",
    entryType: "公司",
    sourceFingerprints: ["fingerprint_1"]
  });

  assert.deepEqual(context.entries.map((entry) => entry.id), ["company_1"]);
  assert.deepEqual(context.sources.map((source) => source.id), ["source_1"]);
  assert.deepEqual(context.companyTaxonomy, [{ id: "taxonomy" }]);
  assert.equal(context.draftCount, 7);
  assert.deepEqual(sourceReads, [{ fingerprints: ["fingerprint_1"], type: "公司" }]);
  assert.equal(queries.some(({ sql }) => /wiki_state|readState/i.test(sql)), false);
});
