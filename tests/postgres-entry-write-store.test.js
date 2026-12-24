const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresEntryWriteStore,
  clearEntryDeleteTombstoneWithClient,
  deleteEntryDerivedRowsWithClient,
  recordEntryDeleteTombstoneWithClient
} = require("../storage/postgres/postgres-entry-write-store.js");

test("replaceEntrySourceLinks atomically replaces forward and reverse source links", async () => {
  const writtenSources = [];
  let writtenEntry = null;
  const client = {
    query: async (sql, params = []) => {
      const normalized = normalizeSql(sql);
      if (normalized.startsWith("SELECT data FROM wiki_entries")) {
        return { rows: [{ data: { id: "entry_1", title: "SuperPlane", type: "公司", sourceIds: ["clean", "polluted"] } }] };
      }
      if (normalized.startsWith("SELECT id, data FROM wiki_sources_core WHERE data->'usedBy'")) {
        return { rows: [{ id: "polluted", data: { id: "polluted", title: "Super.com", usedBy: ["entry_1"] } }] };
      }
      if (normalized.startsWith("SELECT id, data FROM wiki_sources_core WHERE id = ANY")) {
        return { rows: [
          { id: "clean", data: { id: "clean", title: "SuperPlane", usedBy: [] } },
          { id: "polluted", data: { id: "polluted", title: "Super.com", usedBy: ["entry_1", "other"] } }
        ] };
      }
      if (normalized.startsWith("INSERT INTO wiki_entries")) {
        writtenEntry = JSON.parse(params[6]);
      }
      return { rows: [], rowCount: 1 };
    }
  };
  const store = createPostgresEntryWriteStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    upsertSourceWithClient: async (_tx, source) => writtenSources.push(source),
    stableHash: () => "hash",
    dateOrNull: (value) => value || null
  });

  const result = await store.replaceEntrySourceLinks("entry_1", ["clean"], {
    updatedAt: "2026-07-21T03:00:00.000Z",
    sourceRecords: [{ id: "polluted", title: "Super.com", publicPages: [], usedBy: ["other"] }]
  });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(writtenEntry.sourceIds, ["clean"]);
  assert.equal(writtenEntry.updatedAt, "2026-07-21T03:00:00.000Z");
  assert.deepEqual(writtenSources.find((source) => source.id === "clean").usedBy, ["entry_1"]);
  assert.deepEqual(writtenSources.find((source) => source.id === "polluted").usedBy, ["other"]);
  assert.deepEqual(writtenSources.find((source) => source.id === "polluted").publicPages, []);
});

test("removeEntrySourceRef mutates locked rows and queues cleanup in the same transaction", async () => {
  let writtenSource = null;
  let writtenEntry = null;
  let queuedJob = null;
  const client = {
    query: async (sql, params = []) => {
      const normalized = normalizeSql(sql);
      if (normalized.startsWith("SELECT data FROM wiki_entries")) {
        return { rows: [{ data: { id: "entry_1", sourceIds: ["source_1"], concurrentField: "entry-new" } }] };
      }
      if (normalized.startsWith("SELECT data FROM wiki_sources_core")) {
        return { rows: [{ data: {
          id: "source_1",
          usedBy: ["entry_1"],
          publicPages: [{ url: "https://example.com" }],
          concurrentField: "source-new"
        } }] };
      }
      if (normalized.startsWith("SELECT EXISTS")) return { rows: [{ linked: false }] };
      if (normalized.startsWith("INSERT INTO wiki_entries")) writtenEntry = JSON.parse(params[6]);
      if (normalized.startsWith("INSERT INTO wiki_jobs")) queuedJob = JSON.parse(params[15]);
      return { rows: [], rowCount: 1 };
    }
  };
  const store = createPostgresEntryWriteStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    upsertSourceWithClient: async (_tx, source) => { writtenSource = source; },
    stableHash: () => "hash",
    dateOrNull: (value) => value || null
  });
  const cleanupJob = {
    id: "job_cleanup",
    type: "source-vector-cleanup",
    status: "queued",
    payload: { sourceId: "source_1" }
  };

  const result = await store.removeEntrySourceRef("entry_1", "source_1", {
    refKind: "url",
    refIndex: 0,
    updatedAt: "2026-07-21T00:00:00.000Z",
    cleanupJob
  });

  assert.equal(result.ok, true, result.error);
  assert.equal(result.cleanupQueued, true);
  assert.deepEqual(writtenEntry.sourceIds, []);
  assert.equal(writtenEntry.concurrentField, "entry-new");
  assert.deepEqual(writtenSource.publicPages, []);
  assert.equal(writtenSource.concurrentField, "source-new");
  assert.deepEqual(queuedJob, cleanupJob);
});

test("deleteEntryDerivedRowsWithClient cleans entry-derived rows", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql: normalizeSql(sql), params });
      return { rows: [], rowCount: 0 };
    }
  };

  await deleteEntryDerivedRowsWithClient(client, "entry_1");

  assert.deepEqual(calls, [
    {
      sql: "DELETE FROM wiki_entry_directory_categories WHERE entry_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM wiki_entry_versions WHERE entry_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM wiki_industry_reports WHERE entry_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM wiki_lint_findings WHERE target_type = 'entry' AND target_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM wiki_lint_executions WHERE target_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM research_graph_mentions WHERE report_entry_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "DELETE FROM research_graph_edges WHERE report_entry_id = $1",
      params: ["entry_1"]
    },
    {
      sql: "UPDATE research_graph_nodes SET entry_id = NULL, updated_at = now() WHERE entry_id = $1",
      params: ["entry_1"]
    }
  ]);
});

test("entry delete rejects a stale expected revision without deleting data", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      const normalized = normalizeSql(sql);
      calls.push(normalized);
      if (normalized.startsWith("SELECT data, revision FROM wiki_entries")) {
        return { rows: [{ data: { id: "entry_1", title: "最新内容", sourceIds: [] }, revision: 4 }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresEntryWriteStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    hydrateIndustryReportEntry: async (entry) => entry,
    stableHash: () => "hash",
    dateOrNull: (value) => value || null
  });

  const result = await store.deleteEntryRecord("entry_1", { expectedRevision: 3 });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.actualRevision, 4);
  assert.equal(result.staleWriteRejected, true);
  assert.equal(calls.some((sql) => sql.startsWith("DELETE FROM wiki_entries")), false);
  assert.equal(calls.at(-1), "ROLLBACK");
});

function normalizeSql(sql = "") {
  return String(sql || "").replace(/\s+/g, " ").trim();
}

test("entry delete tombstones can be recorded and cleared", async () => {
  const rows = [];
  const client = {
    query: async (sql, params) => {
      const normalized = normalizeSql(sql);
      if (normalized.startsWith("INSERT INTO wiki_entry_delete_tombstones")) {
        rows.splice(0, rows.length, { entry_id: params[0], entry_identity: JSON.parse(params[3]) });
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith("DELETE FROM wiki_entry_delete_tombstones")) {
        const index = rows.findIndex(row => row.entry_id === params[0]);
        if (index >= 0) rows.splice(index, 1);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };

  await recordEntryDeleteTombstoneWithClient(client, {
    id: "entry_1", title: "示例公司", type: "公司", status: "已发布", companyAliases: ["示例"]
  }, "2026-07-07T01:00:00.000Z");
  assert.deepEqual(rows, [{ entry_id: "entry_1", entry_identity: {
    id: "entry_1", title: "示例公司", type: "公司", status: "已发布",
    companyAliases: ["示例"], aliases: []
  } }]);

  await clearEntryDeleteTombstoneWithClient(client, "entry_1");
  assert.deepEqual(rows, []);
});
