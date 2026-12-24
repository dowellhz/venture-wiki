"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresEntryVersionStore
} = require("../storage/postgres/postgres-entry-version-store.js");
const {
  updateEntryVersionPointerWithClient
} = require("../storage/postgres/postgres-entry-write-store.js");

const NOW = "2026-07-19T00:00:00.000Z";

function createTransactionHarness(respond) {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      return respond(sql, params);
    }
  };
  return {
    calls,
    query: client.query,
    withClient: async (run) => run(client)
  };
}

test("entry version store validates entries and records the next version transactionally", async () => {
  const harness = createTransactionHarness(async (sql) => {
    if (sql.includes("SELECT version_no")) return { rows: [{ version_no: 2, snapshot: { title: "Old" } }] };
    return { rows: [] };
  });
  const store = createPostgresEntryVersionStore(harness);

  assert.equal((await store.recordEntryVersion({})).ok, false);
  const result = await store.recordEntryVersion({
    entry: { id: "entry-1", title: "New", type: "公司", sections: {} },
    actor: "alice",
    reason: "update",
    source: "manual",
    diff: { changed: ["title"] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 3);
  assert.match(result.id, /entry_1/);
  assert.equal(harness.calls[0].sql, "BEGIN");
  assert.equal(harness.calls.at(-1).sql, "COMMIT");
  const insert = harness.calls.find(({ sql }) => sql.includes("INSERT INTO wiki_entry_versions"));
  assert.equal(insert.params[5], "update");
  assert.equal(JSON.parse(insert.params[4]).previousVersionNo, 2);
});

test("entry version store contains transaction errors and rolls back missing pointer targets", async () => {
  const failingHarness = createTransactionHarness(async () => {
    throw new Error("database unavailable");
  });
  const failingStore = createPostgresEntryVersionStore(failingHarness);
  const failed = await failingStore.recordEntryVersion({
    entry: { id: "entry-1", title: "Acme", type: "公司" }
  });
  assert.deepEqual(failed, { ok: false, error: "database unavailable" });
  assert.equal(failingHarness.calls.at(-1).sql, "ROLLBACK");

  const missingHarness = createTransactionHarness(async (sql) => {
    if (sql.includes("FOR UPDATE")) return { rows: [] };
    return { rows: [] };
  });
  const missingStore = createPostgresEntryVersionStore({
    ...missingHarness,
    updateEntryVersionPointerWithClient
  });
  assert.equal((await missingStore.recordEntryVersionAndUpdatePointer({
    entry: { id: "missing", title: "Missing" }
  })).error, "entry not found");
  assert.equal(missingHarness.calls.at(-1).sql, "ROLLBACK");
});

test("entry version pointer update locks, inserts and updates the current pointer", async () => {
  const harness = createTransactionHarness(async (sql) => {
    if (sql.includes("FOR UPDATE")) return { rows: [{ id: "entry-1" }] };
    if (sql.includes("SELECT version_no")) return { rows: [] };
    return { rows: [] };
  });
  const store = createPostgresEntryVersionStore({
    ...harness,
    updateEntryVersionPointerWithClient
  });
  const result = await store.recordEntryVersionAndUpdatePointer({
    entry: { id: "entry-1", title: "Acme", type: "公司", sections: {} },
    actor: "alice"
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 1);
  assert.equal(harness.calls.some(({ sql }) => sql.includes("UPDATE wiki_entries")), true);
  assert.equal(harness.calls.at(-1).sql, "COMMIT");
});

test("entry version store pages summaries and reads complete snapshots", async () => {
  const queries = [];
  const query = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("COUNT(*)")) return { rows: [{ total: 4 }] };
    if (sql.includes("snapshot->>'title'")) {
      return { rows: [{
        id: "v3", entry_id: "entry-1", version_no: 3, title: "Acme",
        entry_type: "公司", reason: "update", actor: "alice", source: "manual", created_at: NOW
      }] };
    }
    if (params[0] === "missing") return { rows: [] };
    return { rows: [{
      id: "v3", entry_id: "entry-1", version_no: 3, snapshot: { title: "Acme" },
      diff: { changed: ["title"] }, reason: "update", actor: "alice",
      source: "manual", created_at: NOW
    }] };
  };
  const store = createPostgresEntryVersionStore({
    query,
    withClient: async () => {
      throw new Error("not used");
    }
  });

  const page = await store.listEntryVersions("entry-1", { limit: 1, offset: 2 });
  const version = await store.getEntryVersion("v3");
  const versionByNumber = await store.getEntryVersionByNumber("entry-1", 3);
  const missing = await store.getEntryVersion("missing");
  const invalidVersionNumber = await store.getEntryVersionByNumber("entry-1", 0);

  assert.deepEqual(page, {
    versions: [{
      id: "v3", entryId: "entry-1", versionNo: 3, title: "Acme", type: "公司",
      reason: "update", actor: "alice", source: "manual", createdAt: NOW
    }],
    total: 4,
    limit: 1,
    offset: 2,
    hasMore: true
  });
  assert.equal(version.snapshot.title, "Acme");
  assert.equal(version.createdAt, NOW);
  assert.equal(versionByNumber.versionNo, 3);
  const exactRead = queries.find(({ sql }) => sql.includes("entry_id = $1 AND version_no = $2"));
  assert.deepEqual(exactRead.params, ["entry-1", 3]);
  assert.equal(missing, null);
  assert.equal(invalidVersionNumber, null);
});
