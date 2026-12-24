"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");

class PostgresEntityRelationshipStore {
  constructor({ query, withClient, recordAuditEventWithClient } = {}) {
    if (typeof query !== "function") throw new Error("query is required");
    if (typeof withClient !== "function") throw new Error("withClient is required");
    if (typeof recordAuditEventWithClient !== "function") {
      throw new Error("recordAuditEventWithClient is required");
    }
    this.query = query;
    this.withClient = withClient;
    this.recordAuditEventWithClient = recordAuditEventWithClient;
  }

  async upsertRelationship({
    relationship,
    expectedRevision = 0,
    actor = "identity-projector",
    reason = "entity relationship projection"
  } = {}) {
    if (!relationship?.relationshipId) return Result.fail("relationship is required");
    let expected;
    try {
      expected = normalizeRevision(expectedRevision);
    } catch (error) {
      return Result.fail(error, { code: "IDENTITY_RELATIONSHIP_REVISION_REQUIRED" });
    }
    const fingerprint = relationshipFingerprint(relationship);
    return this.withClient((client) => withTransaction(client, async (tx) => {
      const endpoints = await lockActiveEndpoints(tx, relationship);
      if (!endpoints.ok) return rollback(endpoints);
      const existing = await lockRelationship(tx, relationship.relationshipId);
      if (existing && existing.source_revision === relationship.sourceRevision) {
        if (existing.command_fingerprint !== fingerprint) {
          return rollback(Result.fail("same source revision produced different relationship data", {
            code: "IDENTITY_RELATIONSHIP_SOURCE_CONFLICT"
          }));
        }
        return Result.ok({
          relationshipId: relationship.relationshipId,
          revision: Number(existing.revision),
          idempotent: true
        });
      }
      const actualRevision = Number(existing?.revision || 0);
      if (expected !== actualRevision) {
        return rollback(revisionConflict(expected, actualRevision));
      }
      const revision = actualRevision + 1;
      if (existing) await updateRelationship(tx, relationship, revision, fingerprint);
      else await insertRelationship(tx, relationship, revision, fingerprint);
      await appendRelationshipEvent(tx, {
        relationship,
        revision,
        eventType: existing ? "updated" : "created",
        actor,
        reason
      });
      await this.recordAuditEventWithClient(tx, buildAuditEvent({
        relationship,
        revision,
        type: existing ? "identity.relationship.updated" : "identity.relationship.created",
        actor,
        reason
      }));
      return Result.ok({ relationshipId: relationship.relationshipId, revision, idempotent: false });
    }).catch((error) => Result.fail(error)));
  }

  async revokeRelationship({
    relationshipId,
    expectedRevision,
    actor = "identity-reviewer",
    reason = "entity relationship revoked",
    revokedAt = new Date().toISOString()
  } = {}) {
    let id;
    let expected;
    try {
      id = requiredString(relationshipId, "relationshipId");
      expected = normalizeRevision(expectedRevision, { allowZero: false });
    } catch (error) {
      return Result.fail(error, { code: "IDENTITY_RELATIONSHIP_REVISION_REQUIRED" });
    }
    return this.withClient((client) => withTransaction(client, async (tx) => {
      const existing = await lockRelationship(tx, id);
      if (!existing) return rollback(Result.fail("relationship not found", {
        code: "IDENTITY_RELATIONSHIP_NOT_FOUND"
      }));
      if (Number(existing.revision) !== expected) {
        return rollback(revisionConflict(expected, Number(existing.revision)));
      }
      if (existing.status === "revoked") {
        return Result.ok({ relationshipId: id, revision: expected, idempotent: true });
      }
      const revision = expected + 1;
      const updated = await tx.query(`
        UPDATE wiki_entity_relationships
        SET status = 'revoked', revision = $2, updated_at = $3::timestamptz
        WHERE relationship_id = $1
        RETURNING *
      `, [id, revision, revokedAt]);
      const relationship = mapRelationship(updated.rows?.[0]);
      await appendRelationshipEvent(tx, {
        relationship,
        revision,
        eventType: "revoked",
        actor,
        reason
      });
      await this.recordAuditEventWithClient(tx, buildAuditEvent({
        relationship,
        revision,
        type: "identity.relationship.revoked",
        actor,
        reason
      }));
      return Result.ok({ relationshipId: id, revision, idempotent: false });
    }).catch((error) => Result.fail(error)));
  }

  async listRelationships({ identityId, direction = "both", status = "active", limit = 100 } = {}) {
    const id = requiredString(identityId, "identityId");
    const normalizedDirection = ["subject", "object", "both"].includes(direction) ? direction : "both";
    const requestedLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const clauses = {
      subject: "COALESCE(subject_redirect.target_identity_id, relationship.subject_identity_id) = $1",
      object: "COALESCE(object_redirect.target_identity_id, relationship.object_identity_id) = $1",
      both: "(COALESCE(subject_redirect.target_identity_id, relationship.subject_identity_id) = $1 OR COALESCE(object_redirect.target_identity_id, relationship.object_identity_id) = $1)"
    };
    const result = await this.query(`
      SELECT relationship.*,
             COALESCE(subject_redirect.target_identity_id, relationship.subject_identity_id)
               AS effective_subject_identity_id,
             COALESCE(object_redirect.target_identity_id, relationship.object_identity_id)
               AS effective_object_identity_id
      FROM wiki_entity_relationships relationship
      LEFT JOIN wiki_entity_identity_redirects subject_redirect
        ON subject_redirect.source_identity_id = relationship.subject_identity_id
      LEFT JOIN wiki_entity_identity_redirects object_redirect
        ON object_redirect.source_identity_id = relationship.object_identity_id
      WHERE ${clauses[normalizedDirection]} AND relationship.status = $2
      ORDER BY relationship.updated_at DESC, relationship.relationship_id
      LIMIT $3
    `, [id, String(status || "active"), requestedLimit]);
    return (result.rows || []).map(mapRelationship);
  }

  async findIdentityByResource({ entityType, canonicalResourceType, canonicalResourceId } = {}) {
    const result = await this.query(`
      SELECT identity_id, entity_type, canonical_key, scope_key,
             canonical_resource_type, canonical_resource_id, status, revision, data
      FROM wiki_entity_identities
      WHERE entity_type = $1
        AND canonical_resource_type = $2
        AND canonical_resource_id = $3
        AND status = 'active'
      LIMIT 1
    `, [
      requiredString(entityType, "entityType"),
      requiredString(canonicalResourceType, "canonicalResourceType"),
      requiredString(canonicalResourceId, "canonicalResourceId")
    ]);
    const row = result.rows?.[0];
    return row ? {
      identityId: String(row.identity_id),
      entityType: String(row.entity_type),
      canonicalKey: String(row.canonical_key),
      scopeKey: String(row.scope_key),
      canonicalResourceType: String(row.canonical_resource_type),
      canonicalResourceId: String(row.canonical_resource_id),
      status: String(row.status),
      revision: Number(row.revision || 0),
      data: row.data || {}
    } : null;
  }
}

async function lockActiveEndpoints(client, relationship) {
  const ids = [relationship.subjectIdentityId, relationship.objectIdentityId].sort();
  const result = await client.query(`
    SELECT identity_id, status
    FROM wiki_entity_identities
    WHERE identity_id = ANY($1::text[])
    ORDER BY identity_id
    FOR UPDATE
  `, [ids]);
  const active = new Set((result.rows || [])
    .filter((row) => row.status === "active")
    .map((row) => String(row.identity_id)));
  const missing = ids.filter((id) => !active.has(id));
  return missing.length
    ? Result.fail("relationship endpoints must be active identities", {
      code: "IDENTITY_RELATIONSHIP_ENDPOINT_INVALID", identityIds: missing
    })
    : Result.ok();
}

async function lockRelationship(client, relationshipId) {
  const result = await client.query(`
    SELECT * FROM wiki_entity_relationships
    WHERE relationship_id = $1
    FOR UPDATE
  `, [relationshipId]);
  return result.rows?.[0] || null;
}

async function insertRelationship(client, relationship, revision, fingerprint) {
  await client.query(`
    INSERT INTO wiki_entity_relationships (
      relationship_id, subject_identity_id, predicate, object_identity_id,
      scope_key, status, revision, source_revision, command_fingerprint,
      confidence, evidence, data, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, 'active', $6, $7, $8,
      $9, $10::jsonb, $11::jsonb, $12::timestamptz, $13::timestamptz
    )
  `, relationshipParams(relationship, revision, fingerprint));
}

async function updateRelationship(client, relationship, revision, fingerprint) {
  await client.query(`
    UPDATE wiki_entity_relationships
    SET status = 'active', revision = $2, source_revision = $3,
        command_fingerprint = $4, confidence = $5, evidence = $6::jsonb,
        data = $7::jsonb, updated_at = $8::timestamptz
    WHERE relationship_id = $1
  `, [
    relationship.relationshipId, revision, relationship.sourceRevision, fingerprint,
    relationship.confidence, JSON.stringify(relationship.evidence || {}),
    JSON.stringify(relationship.data || {}), relationship.updatedAt
  ]);
}

async function appendRelationshipEvent(client, { relationship, revision, eventType, actor, reason }) {
  const eventId = `entity-relationship-event-${sha256(`${relationship.relationshipId}:${revision}`)}`;
  await client.query(`
    INSERT INTO wiki_entity_relationship_events (
      event_id, relationship_id, revision, event_type, actor, reason, snapshot, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)
  `, [
    eventId, relationship.relationshipId, revision, eventType, String(actor || ""),
    String(reason || ""), JSON.stringify(relationship), relationship.updatedAt
  ]);
}

function buildAuditEvent({ relationship, revision, type, actor, reason }) {
  return {
    id: `audit-${sha256(`${type}:${relationship.relationshipId}:${revision}`)}`,
    type,
    at: relationship.updatedAt,
    detail: {
      actor, reason, relationshipId: relationship.relationshipId, revision,
      subjectIdentityId: relationship.subjectIdentityId,
      predicate: relationship.predicate,
      objectIdentityId: relationship.objectIdentityId
    }
  };
}

function relationshipParams(relationship, revision, fingerprint) {
  return [
    relationship.relationshipId, relationship.subjectIdentityId, relationship.predicate,
    relationship.objectIdentityId, relationship.scopeKey, revision,
    relationship.sourceRevision, fingerprint, relationship.confidence,
    JSON.stringify(relationship.evidence || {}), JSON.stringify(relationship.data || {}),
    relationship.createdAt, relationship.updatedAt
  ];
}

function relationshipFingerprint(relationship) {
  return sha256(stableStringify({
    subjectIdentityId: relationship.subjectIdentityId,
    predicate: relationship.predicate,
    objectIdentityId: relationship.objectIdentityId,
    scopeKey: relationship.scopeKey,
    sourceRevision: relationship.sourceRevision,
    confidence: relationship.confidence,
    evidence: relationship.evidence || {},
    data: relationship.data || {}
  }));
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableStringify(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

function mapRelationship(row = {}) {
  return {
    relationshipId: String(row.relationship_id || ""),
    subjectIdentityId: String(row.effective_subject_identity_id || row.subject_identity_id || ""),
    predicate: String(row.predicate || ""),
    objectIdentityId: String(row.effective_object_identity_id || row.object_identity_id || ""),
    scopeKey: String(row.scope_key || ""),
    status: String(row.status || ""),
    revision: Number(row.revision || 0),
    sourceRevision: String(row.source_revision || ""),
    confidence: row.confidence === null ? null : Number(row.confidence),
    evidence: row.evidence || {},
    data: row.data || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function revisionConflict(expectedRevision, actualRevision) {
  return Result.fail("relationship revision conflict", {
    code: "IDENTITY_RELATIONSHIP_REVISION_CONFLICT",
    expectedRevision,
    actualRevision,
    staleWriteRejected: true
  });
}

function normalizeRevision(value, { allowZero = true } = {}) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < (allowZero ? 0 : 1)) {
    throw new Error("expectedRevision is required");
  }
  return revision;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

module.exports = { PostgresEntityRelationshipStore, mapRelationship };
