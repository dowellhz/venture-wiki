"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresPersonEntryCommandStore
} = require("../storage/postgres/person/postgres-person-entry-command-store.js");

test("person quality backfill commits version, entry, event and audit atomically", async () => {
  const calls = [];
  const store = createStore({ revision: 4, calls });
  const result = await store.commitPersonQualityBackfill({
    entry: personEntry({ entryRevision: 4, summary: "clean" })
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_5");
  assert.equal(calls.find(([kind]) => kind === "version")[1].entry.summary, "before");
  assert.equal(calls.find(([kind]) => kind === "entry")[1].summary, "clean");
  assert.equal(calls.find(([kind]) => kind === "entry")[1].currentVersionId, "version_5");
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "person.quality_backfill.entry_committed");
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "COMMIT"]);
});

test("person quality backfill rejects stale and non-person writes", async () => {
  const calls = [];
  const store = createStore({ revision: 8, calls });
  const stale = await store.commitPersonQualityBackfill({ entry: personEntry({ entryRevision: 7 }) });
  const company = await store.commitPersonQualityBackfill({
    entry: { ...personEntry({ entryRevision: 8 }), type: "公司" }
  });

  assert.equal(stale.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(stale.staleWriteRejected, true);
  assert.equal(company.ok, false);
  assert.equal(calls.some(([kind]) => ["version", "entry", "event", "audit"].includes(kind)), false);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "ROLLBACK"]);
});

test("person enrichment mutation versions and commits person plus company links atomically", async () => {
  const calls = [];
  const rows = [
    { id: "company_1", data: companyEntry({ entryRevision: undefined }), revision: 2 },
    { id: "person_1", data: personEntry({ summary: "before", entryRevision: undefined }), revision: 4 }
  ];
  const client = {
    query: async (sql) => {
      const operation = String(sql).trim().split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (sql.includes("WHERE id = ANY")) return { rows };
      return { rows: [] };
    }
  };
  const store = createPostgresPersonEntryCommandStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (entry) => ({ entry: { ...entry }, industryReport: null }),
    recordEntryVersionWithClient: async (_tx, payload) => {
      calls.push(["version", payload]);
      return { ok: true, id: "version_5", versionNo: 5 };
    },
    upsertEntryWithClient: async (_tx, entry) => {
      calls.push(["entry", entry]);
      return entry.id === "person_1" ? 5 : 3;
    },
    appendOutboxEventWithClient: async (_tx, event) => calls.push(["event", event]),
    appendAuditEventWithClient: async (_tx, event) => calls.push(["audit", event])
  });

  const result = await store.commitPersonEnrichmentMutation({
    person: personEntry({ entryRevision: 4, summary: "enriched" }),
    changedCompanies: [companyEntry({ entryRevision: 2 })],
    actor: "人物补全"
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 5);
  assert.equal(calls.find(([kind]) => kind === "version")[1].entry.summary, "before");
  assert.equal(calls.filter(([kind]) => kind === "entry").length, 2);
  assert.equal(calls.find(([kind, entry]) => kind === "entry" && entry.id === "person_1")[1].currentVersionId, "version_5");
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.deepEqual(calls.find(([kind]) => kind === "audit")[1].detail.changedCompanyIds, ["company_1"]);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "COMMIT"]);
});

test("person enrichment mutation rejects a stale company projection before versioning", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      const operation = String(sql).trim().split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (sql.includes("WHERE id = ANY")) {
        return { rows: [
          { id: "company_1", data: companyEntry(), revision: 3 },
          { id: "person_1", data: personEntry(), revision: 4 }
        ] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresPersonEntryCommandStore({
    withClient: async (run) => run(client),
    recordEntryVersionWithClient: async () => assert.fail("stale mutation must not version"),
    upsertEntryWithClient: async () => assert.fail("stale mutation must not write"),
    appendOutboxEventWithClient: async () => assert.fail("stale mutation must not emit"),
    appendAuditEventWithClient: async () => assert.fail("stale mutation must not audit")
  });

  const result = await store.commitPersonEnrichmentMutation({
    person: personEntry({ entryRevision: 4 }),
    changedCompanies: [companyEntry({ entryRevision: 2 })]
  });

  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.entryId, "company_1");
  assert.equal(result.staleWriteRejected, true);
  assert.deepEqual(transactionCalls(calls), ["BEGIN", "ROLLBACK"]);
});

function createStore({ revision, calls }) {
  const client = {
    query: async (sql) => {
      const operation = String(sql).trim().split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (sql.includes("SELECT data, revision")) {
        return { rows: [{ data: personEntry({ summary: "before" }), revision }] };
      }
      return { rows: [] };
    }
  };
  return createPostgresPersonEntryCommandStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (entry) => ({
      entry: Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "entryRevision"))
    }),
    recordEntryVersionWithClient: async (_tx, payload) => {
      calls.push(["version", payload]);
      return { ok: true, id: "version_5", versionNo: 5 };
    },
    upsertEntryWithClient: async (_tx, entry) => {
      calls.push(["entry", entry]);
      return revision + 1;
    },
    appendOutboxEventWithClient: async (_tx, event) => calls.push(["event", event]),
    appendAuditEventWithClient: async (_tx, event) => calls.push(["audit", event])
  });
}

function personEntry(patch = {}) {
  return {
    id: "person_1",
    type: "人物",
    title: "张三",
    summary: "before",
    sections: {},
    personProfile: {},
    personFacts: [],
    sourceIds: [],
    updatedAt: "2026-10-05T12:00:00.000Z",
    ...patch
  };
}

function companyEntry(patch = {}) {
  return {
    id: "company_1",
    type: "公司",
    title: "示例科技",
    peopleLinks: [],
    updatedAt: "2026-10-05T12:00:00.000Z",
    ...patch
  };
}

function transactionCalls(calls) {
  return calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind);
}
