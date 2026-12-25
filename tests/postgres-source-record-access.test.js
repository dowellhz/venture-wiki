"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresSourceStore
} = require("../storage/postgres/postgres-source-record-access.js");

test("Postgres source access marks only actively linked fingerprint matches for ingest duplicate checks", async () => {
  const calls = [];
  const store = createPostgresSourceStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          data: { id: "source_1", sourceFingerprint: "fingerprint_1" }
        }]
      };
    },
    stableHash: () => "hash",
    dateOrNull: (value) => value
  });

  const sources = await store.readActiveSourcesByFingerprints([
    "fingerprint_1",
    "fingerprint_1",
    ""
  ], "公司");

  assert.deepEqual(calls[0].params, [["fingerprint_1"], "公司"]);
  assert.match(calls[0].sql, /wiki_entries/);
  assert.match(calls[0].sql, /wiki_drafts/);
  assert.deepEqual(sources, [{
    id: "source_1",
    sourceFingerprint: "fingerprint_1",
    ingestActiveUsageTypes: ["公司"]
  }]);
});

test("Postgres source access exposes content revision only when explicitly requested", async () => {
  const store = createPostgresSourceStore({
    query: async () => ({ rows: [{ data: { id: "source_1", title: "Source" }, content_hash: "hash_1" }] }),
    stableHash: () => "hash",
    dateOrNull: (value) => value
  });

  assert.deepEqual(await store.readSourceById("source_1"), { id: "source_1", title: "Source" });
  assert.deepEqual(await store.readSourceById("source_1", { includeRevision: true }), {
    id: "source_1",
    title: "Source",
    sourceRevision: "hash_1"
  });
});

test("source title projection avoids loading source bodies during search", async () => {
  const store = createPostgresSourceStore({ query: async (sql, params) => {
    assert.match(sql, /SELECT id, title FROM wiki_sources_core/);
    assert.deepEqual(params, [["s1"]]);
    return { rows: [{ id: "s1", title: "Source" }] };
  } });
  assert.deepEqual(await store.readSourcesByIds(["s1", "s1"], { projection: "title" }), [{ id: "s1", title: "Source" }]);
  assert.deepEqual(await store.readSourcesByIds([], { projection: "title" }), []);
});
