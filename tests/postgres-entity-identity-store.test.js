"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { EntityIdentityPort } = require("../core/ports/entity-identity-port.js");
const {
  PostgresEntityIdentityStore
} = require("../storage/postgres/identity/postgres-entity-identity-store.js");

test("entity identity store registers identity and aliases in one transaction", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql: String(sql), params });
      return { rows: [{ identity_id: "identity_1", revision: 1 }] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client)
  });

  const result = await store.registerIdentity({
    identity: {
      identityId: "identity_1", entityType: "company", canonicalKey: "acme",
      scopeKey: "global:acme", canonicalResourceType: "us_company",
      canonicalResourceId: "us_1", status: "active", revision: 1,
      data: {}, createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z"
    },
    aliases: [{
      aliasId: "alias_1", identityId: "identity_1", entityType: "company",
      aliasKey: "acme", aliasText: "Acme", confidence: 0.9, evidence: {}, status: "active"
    }],
    identifiers: [{
      identifierId: "identifier_1", identityId: "identity_1", entityType: "company",
      identifierType: "registration_number", identifierKey: "ABC123",
      identifierValue: "ABC-123", scopeKey: "us", confidence: 1, evidence: {}, status: "active"
    }]
  });

  assert.ok(store instanceof EntityIdentityPort);
  assert.equal(result.ok, true);
  assert.equal(result.aliasCount, 1);
  assert.equal(result.identifierCount, 1);
  assert.equal(calls[0].sql.trim(), "BEGIN");
  assert.match(calls[1].sql, /SELECT identity_id/);
  assert.match(calls[2].sql, /INSERT INTO wiki_entity_identities/);
  assert.match(calls[3].sql, /INSERT INTO wiki_entity_aliases/);
  assert.match(calls[4].sql, /INSERT INTO wiki_entity_external_identifiers/);
  assert.equal(calls.at(-1).sql.trim(), "COMMIT");
});

test("entity identity registration reuses a legacy active identity for the same resource", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("SELECT identity_id")) {
        return { rows: [{ identity_id: "identity_legacy" }] };
      }
      return { rows: [{ identity_id: "identity_legacy", revision: 3 }] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client)
  });

  const result = await store.registerIdentity({
    identity: {
      identityId: "identity_stable", entityType: "company", canonicalKey: "acme",
      scopeKey: "resource:entry_1", canonicalResourceType: "wiki_entry",
      canonicalResourceId: "entry_1", status: "active", revision: 1,
      data: {}, createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z"
    },
    aliases: [{
      aliasId: "alias_for_stable", identityId: "identity_stable", entityType: "company",
      aliasKey: "acme", aliasText: "Acme", confidence: 1, evidence: {}, status: "active"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.identityId, "identity_legacy");
  assert.equal(result.requestedIdentityId, "identity_stable");
  assert.equal(result.reusedExistingIdentity, true);
  const identityInsert = calls.find((call) => call.sql.startsWith("INSERT INTO wiki_entity_identities"));
  const aliasInsert = calls.find((call) => call.sql.startsWith("INSERT INTO wiki_entity_aliases"));
  assert.equal(identityInsert.params[0], "identity_legacy");
  assert.equal(aliasInsert.params[1], "identity_legacy");
  assert.notEqual(aliasInsert.params[0], "alias_for_stable");
});

test("entity identity alias lookup returns every ambiguous active candidate", async () => {
  const store = new PostgresEntityIdentityStore({
    query: async (sql, params) => {
      assert.deepEqual(params, ["person", "张伟", 20]);
      assert.match(String(sql), /wiki_entity_identity_redirects/);
      assert.match(String(sql), /COALESCE\(redirect.target_identity_id, source_identity.identity_id\)/);
      return { rows: [candidateRow("identity_1"), candidateRow("identity_2")] };
    },
    withClient: async () => {}
  });

  const candidates = await store.findAliasCandidates({ entityType: "person", aliasKey: "张伟" });

  assert.deepEqual(candidates.map((item) => item.identityId), ["identity_1", "identity_2"]);
});

test("entity identity store appends revision-bound resolution decisions idempotently", async () => {
  const calls = [];
  const store = new PostgresEntityIdentityStore({
    query: async (sql, params) => {
      calls.push({ sql: String(sql), params });
      return { rows: [{ decision_id: "decision_1" }] };
    },
    withClient: async () => {}
  });

  const result = await store.recordResolutionDecision({
    decisionId: "decision_1", subjectType: "candidate", subjectId: "candidate_1",
    subjectRevision: "revision_2", policyVersion: "identity-policy-v1",
    decisionFingerprint: "fingerprint_1", outcome: "manual_review", identityId: "",
    confidence: 0.6, evidence: {}, reason: "ambiguous", decidedBy: "resolver",
    decidedAt: "2026-10-05T00:00:00Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.appended, true);
  assert.match(calls[0].sql, /ON CONFLICT .*decision_fingerprint/s);
});

test("entity identity metrics expose ambiguous and duplicate identity pressure", async () => {
  const store = new PostgresEntityIdentityStore({
    query: async (sql) => {
      assert.match(String(sql), /ambiguous_alias_keys/);
      assert.match(String(sql), /duplicate_canonical_groups/);
      return { rows: [{
        active_identities: "12",
        active_aliases: "30",
        active_alias_keys: "24",
        active_relationships: "8",
        revoked_relationships: "2",
        ambiguous_alias_keys: "3",
        duplicate_canonical_groups: "2",
        decisions_total: "10",
        decisions_matched: "4",
        decisions_create_new: "3",
        decisions_manual_review: "2",
        decisions_rejected: "1"
      }] };
    },
    withClient: async () => {}
  });

  assert.deepEqual(await store.readMetrics(), {
    activeIdentities: 12,
    activeAliases: 30,
    activeExternalIdentifiers: 0,
    activeRelationships: 8,
    revokedRelationships: 2,
    activeAliasKeys: 24,
    ambiguousAliasKeys: 3,
    duplicateCanonicalGroups: 2,
    decisions: { total: 10, matched: 4, createNew: 3, manualReview: 2, rejected: 1 },
    manualReviewRate: 0.2
  });
});

test("entity identity store resolves strong external identifiers", async () => {
  const store = new PostgresEntityIdentityStore({
    query: async (_sql, params) => {
      assert.deepEqual(params, ["company", "registration_number", "ABC123", "us", 20]);
      return { rows: [{
        ...candidateRow("identity_1"),
        identifier_type: "registration_number",
        identifier_value: "ABC-123",
        identifier_scope_key: "us"
      }] };
    },
    withClient: async () => {}
  });

  const candidates = await store.findIdentifierCandidates({
    entityType: "company",
    identifierType: "registration_number",
    identifierKey: "ABC123",
    scopeKey: "us"
  });

  assert.equal(candidates[0].matchedIdentifier.type, "registration_number");
  assert.equal(candidates[0].canonicalResourceId, "identity_1");
});

test("entity identity registration rolls back an external identifier owned by another identity", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(String(sql).trim());
      if (String(sql).includes("wiki_entity_external_identifiers")) return { rows: [] };
      return { rows: [{ identity_id: "identity_2" }] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client)
  });

  const result = await store.registerIdentity({
    identity: {
      identityId: "identity_2", entityType: "company", canonicalKey: "other",
      scopeKey: "resource:2", canonicalResourceType: "wiki_entry",
      canonicalResourceId: "company_2", status: "active", revision: 1,
      data: {}, createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z"
    },
    identifiers: [{
      identifierId: "identifier_2", identityId: "identity_2", entityType: "company",
      identifierType: "registration_number", identifierKey: "ABC123",
      identifierValue: "ABC-123", scopeKey: "us", confidence: 1, evidence: {}, status: "active"
    }]
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /already belongs to another identity/);
  assert.equal(calls.at(-1), "ROLLBACK");
});

test("entity identity split reactivates a redirected identity with revision and audit guards", async () => {
  const calls = [];
  const audits = [];
  const client = {
    query: async (sql) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push(normalized);
      if (normalized.startsWith("SELECT identity_id, status, revision")) {
        return { rows: [{
          identity_id: "identity_old", status: "merged", revision: 4,
          canonical_resource_type: "wiki_entry", canonical_resource_id: "entry_old"
        }] };
      }
      if (normalized.startsWith("SELECT target_identity_id")) {
        return { rows: [{ target_identity_id: "identity_current" }] };
      }
      if (normalized.startsWith("SELECT id FROM wiki_entries")) {
        return { rows: [{ id: "entry_old" }] };
      }
      if (normalized.startsWith("UPDATE wiki_entity_identities")) return { rows: [{ revision: 5 }] };
      return { rows: [] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    recordAuditEventWithClient: async (_tx, event) => audits.push(event)
  });

  const result = await store.splitIdentityRedirect({
    sourceIdentityId: "identity_old",
    expectedRevision: 4,
    actor: "reviewer",
    reason: "wrong merge",
    decidedAt: "2026-10-05T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 5);
  assert.equal(result.previousTargetIdentityId, "identity_current");
  assert.equal(calls.some((sql) => sql.startsWith("DELETE FROM wiki_entity_identity_redirects")), true);
  assert.equal(audits[0].type, "identity.redirect.split");
  assert.equal(calls.at(-1), "COMMIT");
});

test("entity identity split keeps the redirect when its canonical resource was deleted", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push(normalized);
      if (normalized.startsWith("SELECT identity_id, status, revision")) {
        return { rows: [{
          identity_id: "identity_old", status: "merged", revision: 4,
          canonical_resource_type: "wiki_entry", canonical_resource_id: "entry_deleted"
        }] };
      }
      if (normalized.startsWith("SELECT target_identity_id")) {
        return { rows: [{ target_identity_id: "identity_current" }] };
      }
      return { rows: [] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    recordAuditEventWithClient: async () => {}
  });

  const result = await store.splitIdentityRedirect({
    sourceIdentityId: "identity_old",
    expectedRevision: 4
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_SPLIT_RESOURCE_RESTORE_REQUIRED");
  assert.equal(result.canonicalResourceId, "entry_deleted");
  assert.equal(result.contentRetained, true);
  assert.equal(calls.some((sql) => sql.startsWith("DELETE FROM wiki_entity_identity_redirects")), false);
  assert.equal(calls.at(-1), "ROLLBACK");
});

test("entity identity split rejects stale revisions without deleting the redirect", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push(normalized);
      if (normalized.startsWith("SELECT identity_id, status, revision")) {
        return { rows: [{
          identity_id: "identity_old", status: "merged", revision: 5,
          canonical_resource_type: "wiki_entry", canonical_resource_id: "entry_old"
        }] };
      }
      return { rows: [] };
    }
  };
  const store = new PostgresEntityIdentityStore({
    query: (...args) => client.query(...args),
    withClient: async (run) => run(client),
    recordAuditEventWithClient: async () => {}
  });

  const result = await store.splitIdentityRedirect({
    sourceIdentityId: "identity_old",
    expectedRevision: 4
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(calls.some((sql) => sql.startsWith("DELETE FROM wiki_entity_identity_redirects")), false);
  assert.equal(calls.at(-1), "ROLLBACK");
});

function candidateRow(identityId) {
  return {
    identity_id: identityId,
    entity_type: "person",
    canonical_key: "张伟",
    scope_key: `resource:${identityId}`,
    canonical_resource_type: "wiki_entry",
    canonical_resource_id: identityId,
    status: "active",
    revision: 1,
    data: {},
    alias_text: "张伟",
    locale: "zh-CN",
    source_type: "published_entry",
    confidence: "0.9",
    evidence: {}
  };
}
