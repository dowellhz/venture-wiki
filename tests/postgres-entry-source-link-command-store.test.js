"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresEntrySourceLinkCommandStore
} = require("../storage/postgres/entry/postgres-entry-source-link-command-store.js");

test("source-link maintenance commits both directions, version, outbox and audit atomically", async () => {
  const calls = [];
  const store = createStore({ revision: 4, calls });
  const result = await store.commitEntrySourceLinkMaintenance({
    entryId: "entry_1",
    expectedRevision: 4,
    entryPatch: { sourceIds: ["src1", "src2"] },
    sourcePatches: [{ sourceId: "src1", patch: { usedBy: ["entry_1"] } }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 5);
  assert.deepEqual(calls.find(([kind]) => kind === "source")[1].usedBy, ["other", "entry_1"]);
  assert.deepEqual(calls.find(([kind]) => kind === "entry")[1].sourceIds, ["src1", "src2"]);
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "entry.source-links.maintained");
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "COMMIT"]);
});

test("source-link maintenance rejects stale revisions before writes", async () => {
  const calls = [];
  const store = createStore({ revision: 5, calls });
  const result = await store.commitEntrySourceLinkMaintenance({
    entryId: "entry_1",
    expectedRevision: 4,
    entryPatch: { sourceIds: ["src1"] }
  });

  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(calls.some(([kind]) => ["source", "version", "entry", "event", "audit"].includes(kind)), false);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "ROLLBACK"]);
});

test("source-link maintenance rolls back when a planned source is missing", async () => {
  const calls = [];
  const store = createStore({ revision: 4, calls, missingSource: true });
  const result = await store.commitEntrySourceLinkMaintenance({
    entryId: "entry_1",
    expectedRevision: 4,
    sourcePatches: [{ sourceId: "missing", patch: { usedBy: ["entry_1"] } }]
  });

  assert.equal(result.code, "SOURCE_NOT_FOUND");
  assert.deepEqual(result.missingSourceIds, ["missing"]);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "ROLLBACK"]);
});

function createStore({ revision, calls, missingSource = false }) {
  const client = {
    async query(sql) {
      const text = String(sql).trim();
      const operation = text.split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (text.includes("SELECT revision, data FROM wiki_entries")) {
        return { rows: [{ revision, data: entry() }] };
      }
      if (text.includes("SELECT id FROM wiki_sources_core WHERE data->'usedBy'")) {
        return { rows: [{ id: "src2" }] };
      }
      if (text.includes("SELECT id, data FROM wiki_sources_core")) {
        return {
          rows: missingSource ? [] : [
            { id: "src1", data: { id: "src1", usedBy: ["other", { bad: true }, "[object Object]"] } },
            { id: "src2", data: { id: "src2", usedBy: ["entry_1"] } }
          ]
        };
      }
      return { rows: [] };
    }
  };
  return createPostgresEntrySourceLinkCommandStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (value) => ({
      entry: Object.fromEntries(Object.entries(value).filter(([key]) => key !== "entryRevision"))
    }),
    recordEntryVersionWithClient: async (_tx, payload) => {
      calls.push(["version", payload]);
      return { ok: true, id: "version_2", versionNo: 2 };
    },
    upsertSourceWithClient: async (_tx, value) => calls.push(["source", value]),
    upsertEntryWithClient: async (_tx, value) => {
      calls.push(["entry", value]);
      return revision + 1;
    },
    appendOutboxEventWithClient: async (_tx, value) => calls.push(["event", value]),
    appendAuditEventWithClient: async (_tx, value) => calls.push(["audit", value])
  });
}

function entry() {
  return {
    id: "entry_1",
    title: "Company",
    type: "公司",
    status: "已发布",
    sourceIds: ["src1"]
  };
}

function transactionCalls(calls) {
  return calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind);
}
