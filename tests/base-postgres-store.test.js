"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { BasePostgresStore } = require("../storage/postgres/base-postgres-template.js");

test("BasePostgresStore reads one JSON row by id", async () => {
  const calls = [];
  const store = new BasePostgresStore({
    tableName: "wiki_drafts",
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { id: "draft_1", title: "草稿" } }] };
    }
  });

  assert.deepEqual(await store.readJsonById("draft_1"), { id: "draft_1", title: "草稿" });
  assert.match(calls[0].sql, /FROM wiki_drafts WHERE id = \$1 LIMIT 1/);
  assert.deepEqual(calls[0].params, ["draft_1"]);
});

test("BasePostgresStore reads JSON rows by ids in requested order", async () => {
  const store = new BasePostgresStore({
    tableName: "wiki_sources_core",
    query: async () => ({
      rows: [
        { id: "source_2", data: { id: "source_2" } },
        { id: "source_1", data: { id: "source_1" } }
      ]
    })
  });

  assert.deepEqual(await store.readJsonByIds(["source_1", "source_2", "source_1"]), [
    { id: "source_1" },
    { id: "source_2" }
  ]);
});

test("BasePostgresStore writes JSON by id with hash and timestamp columns", async () => {
  const calls = [];
  const store = new BasePostgresStore({
    tableName: "wiki_app_state",
    idColumn: "key",
    dataColumn: "value",
    contentHashColumn: "content_hash",
    updatedAtColumn: "updated_at",
    stableHash: (value) => `hash:${value.enabled}`,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rowCount: 1 };
    }
  });

  assert.deepEqual(await store.writeJsonById("feature", { enabled: true }), { ok: true, id: "feature" });
  assert.match(calls[0].sql, /INSERT INTO wiki_app_state \(key, value, content_hash, updated_at\)/);
  assert.match(calls[0].sql, /ON CONFLICT \(key\) DO UPDATE SET/);
  assert.deepEqual(calls[0].params, ["feature", JSON.stringify({ enabled: true }), "hash:true"]);
});

test("BasePostgresStore reads all JSON rows with optional filters", async () => {
  const calls = [];
  const store = new BasePostgresStore({
    tableName: "wiki_entries",
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { id: "entry_1" } }] };
    }
  });

  assert.deepEqual(await store.readAllJson({
    whereSql: "entry_type = $1",
    params: ["公司"],
    orderBySql: "title, id"
  }), [{ id: "entry_1" }]);
  assert.match(calls[0].sql, /FROM wiki_entries WHERE entry_type = \$1 ORDER BY title, id/);
  assert.deepEqual(calls[0].params, ["公司"]);
});

test("BasePostgresStore supports exists and delete by id", async () => {
  const calls = [];
  const store = new BasePostgresStore({
    tableName: "wiki_jobs",
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT 1/.test(sql)) return { rows: [{ "?column?": 1 }] };
      return { rowCount: 1 };
    }
  });

  assert.equal(await store.existsById("job_1"), true);
  assert.equal(await store.deleteJsonById("job_1"), true);
  assert.match(calls[0].sql, /SELECT 1 FROM wiki_jobs WHERE id = \$1 LIMIT 1/);
  assert.match(calls[1].sql, /DELETE FROM wiki_jobs WHERE id = \$1/);
});

test("BasePostgresStore rejects unsafe SQL identifiers", () => {
  assert.throws(() => new BasePostgresStore({
    tableName: "wiki_drafts; DROP TABLE wiki_drafts",
    query: async () => ({ rows: [] })
  }), /safe SQL identifier/);
});
