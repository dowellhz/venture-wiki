"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresCompanySimilarityFeedbackStore
} = require("../storage/postgres/knowledge-operations/postgres-company-similarity-feedback-store.js");
const {
  createPostgresEntityWatchStore
} = require("../storage/postgres/knowledge-operations/postgres-entity-watch-store.js");
const {
  createPostgresKnowledgeOperationsStore
} = require("../storage/postgres/knowledge-operations/postgres-knowledge-operations-store.js");
const {
  createPostgresRelationFeedbackStore
} = require("../storage/postgres/knowledge-operations/postgres-relation-feedback-store.js");
const {
  createPostgresSourceProcessingStore
} = require("../storage/postgres/knowledge-operations/postgres-source-processing-store.js");

const NOW = "2026-07-19T00:00:00.000Z";

test("knowledge operations store assembles every injected Postgres collaborator", () => {
  const store = createPostgresKnowledgeOperationsStore({
    query: async () => ({ rows: [] }),
    withClient: async (run) => run({ query: async () => ({ rows: [] }) })
  });

  assert.deepEqual(Object.keys(store).sort(), [
    "companySimilarityFeedback",
    "corpusFrontier",
    "entityWatch",
    "knowledgeGaps",
    "maintenanceEvidence",
    "relationFeedback",
    "researchGraphKnowledge",
    "sourceProcessing"
  ]);
});

test("company similarity feedback store upserts and resolves the opposite candidate", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO")) {
      return { rows: [{
        ref_type: "wiki_entry",
        company_a_id: "a",
        company_b_id: "b",
        decision: "similar",
        reason: "same market",
        actor: "tester",
        created_at: NOW,
        updated_at: NOW
      }] };
    }
    return { rows: [
      { ref_type: "wiki_entry", company_a_id: "a", company_b_id: "b", decision: "similar" },
      { ref_type: "wiki_entry", company_a_id: "c", company_b_id: "a", decision: "different" }
    ] };
  };
  const store = createPostgresCompanySimilarityFeedbackStore({ query });

  const saved = await store.upsertCompanySimilarityFeedback({
    refType: "wiki_entry",
    companyAId: "a",
    companyBId: "b",
    decision: "similar",
    updatedAt: NOW
  });
  const listed = await store.listCompanySimilarityFeedback({ refType: "wiki_entry", companyId: "a" });

  assert.equal(saved.ok, true);
  assert.equal(saved.feedback.createdAt, NOW);
  assert.deepEqual(listed.map(({ candidateId }) => candidateId), ["b", "c"]);
  assert.equal(calls[0].params[4], "");
  assert.equal(calls[0].params[5], "");
});

test("entity watch store covers lifecycle, filters, mapping and unread changes", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("INSERT INTO wiki_entity_watches")) {
      return { rows: [{
        id: "watch-1", actor: "alice", ref_type: "wiki_entry", ref_id: "entry-1",
        label: "Acme", channels: ["in_app"], created_at: NOW, updated_at: NOW
      }] };
    }
    if (sql.includes("DELETE FROM")) return { rows: [{ id: "watch-1" }] };
    if (sql.includes("WITH watched")) {
      return { rows: [
        {
          ref_type: "wiki_entry", ref_id: "entry-1", label: "Acme",
          version_id: "v2", version_no: "2", reason: "update", changed_by: "bob",
          source: "manual", created_at: "2026-07-20T00:00:00.000Z", last_seen_at: NOW
        },
        {
          ref_type: "wiki_entry", ref_id: "entry-1", label: "Acme",
          version_id: "v1", version_no: 1, created_at: NOW, last_seen_at: null
        }
      ] };
    }
    if (sql.includes("UPDATE wiki_entity_watches")) return { rows: [{ id: "watch-1" }] };
    return { rows: [{
      id: "watch-1", actor: "alice", ref_type: "wiki_entry", ref_id: "entry-1",
      label: "Acme", channels: null, last_seen_at: NOW, created_at: NOW, updated_at: NOW
    }] };
  };
  const store = createPostgresEntityWatchStore({ query });

  const saved = await store.upsertEntityWatch({
    id: "watch-1", actor: "alice", refType: "wiki_entry", refId: "entry-1",
    label: "Acme", createdAt: NOW
  });
  const watches = await store.listEntityWatches({ actor: "alice" });
  const changes = await store.listEntityWatchChanges({ actor: "alice", limit: 2 });
  const marked = await store.markEntityWatchesSeen({
    actor: "alice", refType: "wiki_entry", refId: "entry-1", seenAt: NOW
  });
  const removed = await store.deleteEntityWatch({
    actor: "alice", refType: "wiki_entry", refId: "entry-1"
  });

  assert.equal(saved.watch.channels[0], "in_app");
  assert.deepEqual(watches[0].channels, []);
  assert.deepEqual(changes.map(({ unread }) => unread), [true, true]);
  assert.equal(changes[0].versionNo, 2);
  assert.deepEqual(marked, { ok: true, marked: 1, seenAt: NOW });
  assert.equal(removed.removed, 1);
  assert.deepEqual(calls.find(({ sql }) => sql.includes("UPDATE wiki_entity_watches")).params, [
    "alice", NOW, "wiki_entry", "entry-1"
  ]);
});

test("relation feedback store builds optional filters and clamps its limit", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{
      id: "feedback-1",
      relation_id: "relation-1",
      owner_ref_type: "wiki_entry",
      owner_ref_id: "entry-1",
      decision: "confirm",
      reason: "verified",
      actor: "alice",
      status: "active",
      created_at: NOW,
      updated_at: NOW
    }] };
  };
  const store = createPostgresRelationFeedbackStore({ query });

  const saved = await store.upsertRelationFeedback({
    id: "feedback-1", relationId: "relation-1", ownerRefType: "wiki_entry",
    ownerRefId: "entry-1", decision: "confirm", reason: "verified",
    actor: "alice", status: "active", createdAt: NOW
  });
  const listed = await store.listRelationFeedback({
    ownerRefType: "wiki_entry", ownerRefId: "entry-1", status: "active", limit: 999
  });
  await store.listRelationFeedback({ limit: 0 });

  assert.equal(saved.feedback.relationId, "relation-1");
  assert.equal(listed[0].updatedAt, NOW);
  assert.deepEqual(calls[1].params, ["wiki_entry", "entry-1", "active", 200]);
  assert.deepEqual(calls[2].params, [100]);
});

test("source processing store filters invalid attempts and commits valid records", async () => {
  const transactionCalls = [];
  const listCalls = [];
  const client = {
    query: async (sql, params) => {
      transactionCalls.push({ sql, params });
      return { rows: [] };
    }
  };
  const store = createPostgresSourceProcessingStore({
    query: async (sql, params) => {
      listCalls.push({ sql, params });
      return { rows: [{
        id: "attempt-1", owner_type: "wiki_entry", owner_id: "entry-1",
        url: "https://example.com", field_mappings: null, lineage: null,
        attempt_no: "2", created_at: NOW, updated_at: NOW
      }] };
    },
    withClient: async (run) => run(client)
  });

  assert.equal((await store.recordSourceProcessingAttempts([{}, null])).recorded, 0);
  const saved = await store.recordSourceProcessingAttempts([{
    id: "attempt-1",
    ownerType: "wiki_entry",
    ownerId: "entry-1",
    url: "https://example.com",
    createdAt: NOW,
    updatedAt: NOW
  }]);
  const listed = await store.listSourceProcessingAttempts({
    ownerType: "wiki_entry", ownerId: "entry-1", limit: 5
  });

  assert.equal(saved.recorded, 1);
  assert.equal(listed[0].attemptNo, 2);
  assert.deepEqual(listed[0].fieldMappings, []);
  assert.deepEqual(listed[0].lineage, {});
  assert.equal(transactionCalls[0].sql, "BEGIN");
  assert.equal(transactionCalls.at(-1).sql, "COMMIT");
  assert.deepEqual(listCalls[0].params, ["wiki_entry", "entry-1", 5]);
});
