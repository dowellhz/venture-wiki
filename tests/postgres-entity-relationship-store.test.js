"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntityRelationship
} = require("../identity/entity-relationship.js");
const {
  PostgresEntityRelationshipStore
} = require("../storage/postgres/identity/postgres-entity-relationship-store.js");

test("entity relationship store creates current state, history and audit atomically", async () => {
  const { store, calls, audits } = createStoreHarness();
  const result = await store.upsertRelationship({
    relationship: relationship(),
    expectedRevision: 0,
    actor: "projector"
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 1);
  assert.equal(result.idempotent, false);
  assert.equal(calls.some((call) => call.sql.startsWith("INSERT INTO wiki_entity_relationships")), true);
  assert.equal(calls.some((call) => call.sql.startsWith("INSERT INTO wiki_entity_relationship_events")), true);
  assert.equal(audits[0].type, "identity.relationship.created");
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("entity relationship store rejects a stale update before writes", async () => {
  const { store, calls, state } = createStoreHarness();
  state.relationship = relationshipRow({ revision: 3, source_revision: "entry:2" });
  const result = await store.upsertRelationship({
    relationship: relationship({ sourceRevision: "entry:3" }),
    expectedRevision: 2
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_RELATIONSHIP_REVISION_CONFLICT");
  assert.equal(result.actualRevision, 3);
  assert.equal(calls.some((call) => call.sql.startsWith("UPDATE wiki_entity_relationships")), false);
  assert.equal(calls.at(-1).sql, "ROLLBACK");
});

test("entity relationship store treats an identical source revision as idempotent", async () => {
  const { store, state, calls } = createStoreHarness();
  const value = relationship();
  const created = await store.upsertRelationship({ relationship: value, expectedRevision: 0 });
  assert.equal(created.ok, true);
  const insert = calls.find((call) => call.sql.startsWith("INSERT INTO wiki_entity_relationships"));
  state.relationship = relationshipRow({
    source_revision: value.sourceRevision,
    command_fingerprint: insert.params[7]
  });
  calls.length = 0;

  const repeated = await store.upsertRelationship({ relationship: value, expectedRevision: 0 });

  assert.equal(repeated.ok, true);
  assert.equal(repeated.idempotent, true);
  assert.equal(calls.some((call) => call.sql.startsWith("INSERT INTO wiki_entity_relationship_events")), false);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("entity relationship revoke requires the current revision and appends history", async () => {
  const { store, state, calls, audits } = createStoreHarness();
  state.relationship = relationshipRow({ revision: 2, source_revision: "entry:2" });

  const result = await store.revokeRelationship({
    relationshipId: state.relationship.relationship_id,
    expectedRevision: 2,
    revokedAt: "2026-10-05T01:00:00Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 3);
  assert.equal(calls.some((call) => call.sql.startsWith("UPDATE wiki_entity_relationships")), true);
  assert.equal(audits[0].type, "identity.relationship.revoked");
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("entity relationship reads resolve merged endpoints through identity redirects", async () => {
  const store = new PostgresEntityRelationshipStore({
    query: async (sql, params) => {
      assert.match(String(sql), /subject_redirect/);
      assert.match(String(sql), /effective_subject_identity_id/);
      assert.deepEqual(params, ["identity_survivor", "active", 100]);
      return { rows: [relationshipRow({
        subject_identity_id: "identity_duplicate",
        effective_subject_identity_id: "identity_survivor"
      })] };
    },
    withClient: async () => {},
    recordAuditEventWithClient: async () => {}
  });

  const rows = await store.listRelationships({ identityId: "identity_survivor", direction: "subject" });

  assert.equal(rows[0].subjectIdentityId, "identity_survivor");
});

function createStoreHarness() {
  const calls = [];
  const audits = [];
  const state = { relationship: null };
  const client = {
    query: async (sql, params) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("SELECT identity_id, status")) {
        return { rows: [
          { identity_id: "identity_company", status: "active" },
          { identity_id: "identity_person", status: "active" }
        ] };
      }
      if (normalized.startsWith("SELECT * FROM wiki_entity_relationships")) {
        return { rows: state.relationship ? [state.relationship] : [] };
      }
      if (normalized.startsWith("UPDATE wiki_entity_relationships")) {
        state.relationship = relationshipRow({
          ...state.relationship,
          status: "revoked",
          revision: params[1],
          updated_at: params[2]
        });
        return { rows: [state.relationship] };
      }
      return { rows: [] };
    }
  };
  return {
    calls,
    audits,
    state,
    store: new PostgresEntityRelationshipStore({
      query: (...args) => client.query(...args),
      withClient: async (run) => run(client),
      recordAuditEventWithClient: async (_tx, event) => audits.push(event)
    })
  };
}

function relationship(overrides = {}) {
  return createEntityRelationship({
    subjectIdentityId: "identity_person",
    predicate: "works_at",
    objectIdentityId: "identity_company",
    scopeKey: "current",
    sourceRevision: "entry:1",
    confidence: 0.95,
    evidence: { sourceId: "source_1" },
    now: "2026-10-05T00:00:00Z",
    ...overrides
  });
}

function relationshipRow(overrides = {}) {
  const value = relationship();
  return {
    relationship_id: value.relationshipId,
    subject_identity_id: value.subjectIdentityId,
    predicate: value.predicate,
    object_identity_id: value.objectIdentityId,
    scope_key: value.scopeKey,
    status: "active",
    revision: 1,
    source_revision: value.sourceRevision,
    command_fingerprint: "fingerprint",
    confidence: "0.95",
    evidence: value.evidence,
    data: {},
    created_at: value.createdAt,
    updated_at: value.updatedAt,
    ...overrides
  };
}
