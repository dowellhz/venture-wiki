"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresEntryCommandStore
} = require("../storage/postgres/entry/postgres-entry-command-store.js");

test("versioned entry mutation commits version, content, outbox and audit atomically", async () => {
  const calls = [];
  const store = createStore({ existingRevision: 6, calls });
  const result = await store.commitVersionedEntryMutation({
    entry: entry({ entryRevision: 6, summary: "new" }),
    actor: "editor",
    reason: "edit",
    changedFields: ["summary"]
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_7");
  assert.equal(calls.find(([kind]) => kind === "entry")[1].currentVersionId, "version_7");
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "entry.update");
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "COMMIT"]);
});

test("manual entry creation fails on an existing id and versions a new id", async () => {
  const conflictCalls = [];
  const conflictStore = createStore({ existingRevision: 1, calls: conflictCalls });
  const conflict = await conflictStore.commitManualEntryCreation({ entry: entry() });
  assert.equal(conflict.code, "ENTRY_ALREADY_EXISTS");
  assert.deepEqual(transactionCalls(conflictCalls), ["BEGIN", "ROLLBACK"]);

  const calls = [];
  const store = createStore({ existingRevision: null, calls });
  const created = await store.commitManualEntryCreation({
    entry: entry(),
    source: "manual_create"
  });
  assert.equal(created.ok, true);
  assert.equal(created.versionId, "version_7");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "entry.create");
});

test("versioned entry mutation rejects stale revisions before side effects", async () => {
  const calls = [];
  const store = createStore({ existingRevision: 9, calls });
  const result = await store.commitVersionedEntryMutation({
    entry: entry({ entryRevision: 8 })
  });

  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(calls.some(([kind]) => ["version", "entry", "event", "audit"].includes(kind)), false);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "ROLLBACK"]);
});

test("Entry maintenance patch merges under the row lock and preserves identity", async () => {
  const calls = [];
  const store = createStore({ existingRevision: 4, calls });
  const result = await store.commitEntryMaintenancePatch({
    entryId: "entry_1",
    expectedRevision: 4,
    patch: { title: "must-not-replace", summary: "backfilled", renderMode: "markdown" },
    changedFields: ["summary", "renderMode"]
  });

  assert.equal(result.ok, true);
  const written = calls.find(([kind]) => kind === "entry")[1];
  assert.equal(written.id, "entry_1");
  assert.equal(written.title, "报告");
  assert.equal(written.summary, "backfilled");
  assert.equal(written.renderMode, "markdown");
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "COMMIT"]);
});

function createStore({ existingRevision, calls }) {
  const client = {
    query: async (sql) => {
      const operation = String(sql).trim().split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (sql.includes("SELECT revision")) {
        return { rows: existingRevision === null ? [] : [{ revision: existingRevision, data: entry() }] };
      }
      return { rows: [] };
    }
  };
  return createPostgresEntryCommandStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (value) => ({
      entry: Object.fromEntries(Object.entries(value).filter(([key]) => key !== "entryRevision"))
    }),
    recordEntryVersionWithClient: async (_tx, payload) => {
      calls.push(["version", payload]);
      return { ok: true, id: "version_7", versionNo: 7 };
    },
    upsertEntryWithClient: async (_tx, value) => {
      calls.push(["entry", value]);
      return (existingRevision ?? 0) + 1;
    },
    upsertIndustryReportWithClient: async (_tx, value) => calls.push(["report", value]),
    appendOutboxEventWithClient: async (_tx, value) => calls.push(["event", value]),
    appendAuditEventWithClient: async (_tx, value) => calls.push(["audit", value])
  });
}

function entry(patch = {}) {
  return {
    id: "entry_1",
    type: "行业",
    title: "报告",
    status: "已发布",
    summary: "old",
    sourceIds: [],
    updatedAt: "2026-10-05T13:00:00.000Z",
    ...patch
  };
}

function transactionCalls(calls) {
  return calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind);
}
