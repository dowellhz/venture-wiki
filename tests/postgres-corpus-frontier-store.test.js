"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresCorpusFrontierStore,
  mapCorpusFrontierCursorRow,
  mapCorpusFrontierRow
} = require("../storage/postgres/knowledge-operations/postgres-corpus-frontier-store.js");

test("postgres corpus frontier store owns a monotonic dedicated cursor", async () => {
  const calls = [];
  const store = createPostgresCorpusFrontierStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      if (/SELECT changed_at/.test(sql)) {
        return { rows: [{
          changed_at: "2026-08-01T00:00:00.000Z",
          change_type: "entry",
          change_id: "entry_1",
          entry_id: "entry_1"
        }] };
      }
      return { rows: [{ cursor_key: params[0] }] };
    }
  });

  const cursor = await store.readCorpusFrontierCursor("corpusFrontierCursorV1");
  const written = await store.writeCorpusFrontierCursor("corpusFrontierCursorV1", cursor);

  assert.equal(cursor.changedAt, "2026-08-01T00:00:00.000Z");
  assert.equal(written.ok, true);
  assert.equal(written.advanced, true);
  assert.match(calls[1][0], /ON CONFLICT \(cursor_key\) DO UPDATE/);
  assert.match(calls[1][0], /wiki_corpus_frontier_cursors\.changed_at/);
  assert.match(calls[1][0], /< \(EXCLUDED\.changed_at/);
});

test("postgres corpus frontier store reads entry and linked source changes after a tuple cursor", async () => {
  const calls = [];
  const store = createPostgresCorpusFrontierStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [] };
    }
  });
  const result = await store.readCorpusFrontierBatch({
    cursor: {
      changedAt: "2026-08-01T00:00:00.000Z",
      changeType: "entry",
      changeId: "entry_1",
      entryId: "entry_1"
    },
    limit: 10
  });

  assert.equal(result.ok, true);
  assert.match(calls[0][0], /FROM wiki_entries entry/);
  assert.match(calls[0][0], /JOIN LATERAL jsonb_array_elements_text/);
  assert.match(calls[0][0], /jsonb_typeof\(entry\.data->'sourceIds'\) = 'array'/);
  assert.match(calls[0][0], /JOIN wiki_sources_core source ON source\.id = source_ref\.value/);
  assert.match(calls[0][0], /source\.synced_at AS changed_at/);
  assert.doesNotMatch(calls[0][0], /source\.updated_at/);
  assert.match(calls[0][0], /changed_at::text AS changed_at, change_type, change_id, entry_id/);
  assert.equal(calls[0][1][4], 10);
});

test("postgres corpus frontier row mapping preserves stable ordering fields", () => {
  const item = mapCorpusFrontierRow({
    changed_at: "2026-08-01T01:02:03.000Z",
    change_type: "source",
    change_id: "source_1",
    entry_id: "entry_1",
    entry_title: "测试公司",
    revision: "abc:def"
  });
  assert.deepEqual(item, {
    changedAt: "2026-08-01T01:02:03.000Z",
    changeType: "source",
    changeId: "source_1",
    entryId: "entry_1",
    entryTitle: "测试公司",
    revision: "abc:def"
  });
});

test("postgres corpus frontier cursor mapping preserves the tuple", () => {
  assert.deepEqual(mapCorpusFrontierCursorRow({
    changed_at: "2026-08-01T01:02:03.000Z",
    change_type: "source",
    change_id: "source_1",
    entry_id: "entry_1"
  }), {
    changedAt: "2026-08-01T01:02:03.000Z",
    changeType: "source",
    changeId: "source_1",
    entryId: "entry_1"
  });
});

test("postgres corpus frontier mapping preserves sub-millisecond cursor precision", () => {
  const changedAt = "2026-08-11 10:38:28.976935+00";
  assert.equal(mapCorpusFrontierCursorRow({ changed_at: changedAt }).changedAt, changedAt);
  assert.equal(mapCorpusFrontierRow({ changed_at: changedAt }).changedAt, changedAt);
});
