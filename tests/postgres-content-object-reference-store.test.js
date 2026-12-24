"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CONTENT_OBJECT_REFERENCE_LOCATIONS,
  FINANCING_SOURCE_REFERENCE_LOCATIONS,
  createPostgresContentObjectReferenceStore
} = require("../storage/postgres/content/postgres-content-object-reference-store.js");

test("postgres content object reference scan uses only authoritative owner fields", async () => {
  const statements = [];
  const store = createPostgresContentObjectReferenceStore({ query: async (sql, params) => {
    statements.push({ sql, params });
    if (/SELECT id FROM wiki_entries/.test(sql)) return { rows: [{ id: "entry-1" }] };
    if (/SELECT id FROM wiki_sources_core/.test(sql)) return { rows: [{ id: "source-1" }] };
    if (/SELECT id FROM/.test(sql)) return { rows: [] };
    if (/FROM wiki_entries/.test(sql)) return { rows: [{ value: "objects/entries/e1/body.sha256-abc" }] };
    if (/WITH selected AS/.test(sql)) return { rows: [{ value: "objects/sources/s1/text.sha256-def" }] };
    if (/wiki_industry_reports/.test(sql)) return { rows: [{ value: "objects/entries/e2/body.sha256-ghi" }] };
    return { rows: [] };
  } });
  const result = await store.readContentObjectReferences({ maxReferences: 10 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.references, [
    "objects/entries/e1/body.sha256-abc",
    "objects/entries/e2/body.sha256-ghi",
    "objects/sources/s1/text.sha256-def"
  ]);
  assert.equal(result.scannedColumns, CONTENT_OBJECT_REFERENCE_LOCATIONS.length);
  assert.equal(statements.length, 7);
  assert.ok(statements.every(item => !/information_schema|WITH content_refs/.test(item.sql)));
  assert.ok(statements.some(item => /SELECT id FROM wiki_entry_versions/.test(item.sql)));
  assert.ok(statements.some(item => /wiki_sources_core[\s\S]*publicPages/.test(item.sql)));
  assert.deepEqual(statements[1].params, [["entry-1"], "objects/%"]);
  assert.deepEqual(statements[5].params, [["source-1"], "objects/%"]);
});

test("postgres content object reference scan fails closed at capacity", async () => {
  const store = createPostgresContentObjectReferenceStore({ query: async () => ({ rows: [
    { value: "objects/entries/1/a" }, { value: "objects/entries/2/a" }
  ] }) });
  const result = await store.readContentObjectReferences({ maxReferences: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.code, "CONTENT_OBJECT_REFERENCE_LIMIT_EXCEEDED");
});

test("postgres financing source scan uses bounded authoritative workflow fields", async () => {
  const statements = [];
  const store = createPostgresContentObjectReferenceStore({
    query: async (sql, params) => {
      statements.push({ sql, params });
      if (/SELECT task_id FROM wiki_pipeline_stage_checkpoints/.test(sql)) {
        return { rows: [{ task_id: "checkpoint-1" }] };
      }
      if (/wiki_financing_radar_candidates/.test(sql)) {
        return { rows: [{ value: { ref: "financing-radar-sources/aaaaaaaaaaaaaaaaaaaaaaaa-" + "b".repeat(64) + ".txt" } }] };
      }
      return { rows: [] };
    },
    collectReferences: (value, references) => {
      if (value?.ref?.startsWith("financing-radar-sources/")) references.add(value.ref);
    },
    matchNeedle: "financing-radar-sources/",
    referenceScope: "postgres-current-schema:financing-sources"
  });

  const result = await store.readContentObjectReferences({ maxReferences: 10 });

  assert.equal(result.ok, true);
  assert.equal(result.referenceScope, "postgres-current-schema:financing-sources:authoritative-v1");
  assert.equal(result.references.length, 1);
  assert.equal(result.scannedColumns, FINANCING_SOURCE_REFERENCE_LOCATIONS.length);
  assert.equal(statements.length, 5);
  assert.ok(statements.every(item => !/information_schema|WITH financing_refs/.test(item.sql)));
  assert.ok(statements.some(item => /wiki_financing_radar_candidates/.test(item.sql)));
  assert.ok(statements.some(item => /wiki_financing_radar_state/.test(item.sql)));
  assert.ok(statements.some(item => /owner_type='radar_candidate'/.test(item.sql)));
  assert.ok(statements.some(item => /WHERE task_id=\$1/.test(item.sql)));
  assert.ok(statements.some(item => /wiki_jobs/.test(item.sql)));
  assert.deepEqual(statements[0].params, ["%financing-radar-sources/%", 11]);
  assert.deepEqual(statements[2].params, [11]);
  assert.deepEqual(statements[3].params, ["checkpoint-1", "%financing-radar-sources/%"]);
});

test("postgres content reference transaction bounds every cold column scan", async () => {
  const statements = [];
  const client = { query: async (sql, params) => {
    statements.push({ sql, params });
    return { rows: [] };
  } };
  const store = createPostgresContentObjectReferenceStore({
    withClient: async callback => callback(client)
  });

  const result = await store.readContentObjectReferences({ maxReferences: 10 });

  assert.equal(result.ok, true);
  assert.ok(statements.some(item => item.sql === "SET LOCAL statement_timeout = '30s'"));
  assert.equal(statements.filter(item => /SELECT id FROM wiki_/.test(item.sql)).length, 4);
  assert.equal(statements.filter(item => item.params?.[0] === "objects/%").length, 1);
});
