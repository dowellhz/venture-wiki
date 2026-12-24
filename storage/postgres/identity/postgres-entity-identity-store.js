"use strict";

const { createHash } = require("node:crypto");
const { EntityIdentityPort } = require("../../../core/ports/entity-identity-port.js");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const {
  appendAliasWithClient,
  appendIdentifierWithClient,
  decisionParams,
  identityParams,
  mapCandidate,
  mapIdentifierCandidate,
  mapMetrics,
  readCanonicalResourceExists,
  remapAliasIdentity,
  requiredString
} = require("./postgres-entity-identity-store-support.js");

class PostgresEntityIdentityStore extends EntityIdentityPort {
  constructor({ query, withClient, recordAuditEventWithClient = null } = {}) {
    super();
    if (typeof query !== "function") throw new Error("query is required");
    if (typeof withClient !== "function") throw new Error("withClient is required");
    this.query = query;
    this.withClient = withClient;
    this.recordAuditEventWithClient = recordAuditEventWithClient;
  }

  async registerIdentity({ identity, aliases = [], identifiers = [] } = {}) {
    if (!identity?.identityId) return Result.fail("identity is required");
    return this.withClient((client) => withTransaction(client, async (tx) => {
      const existing = await tx.query(`
        SELECT identity_id
        FROM wiki_entity_identities
        WHERE entity_type = $1
          AND canonical_resource_type = $2
          AND canonical_resource_id = $3
          AND status = 'active'
        FOR UPDATE
      `, [
        requiredString(identity.entityType, "entityType"),
        requiredString(identity.canonicalResourceType, "canonicalResourceType"),
        requiredString(identity.canonicalResourceId, "canonicalResourceId")
      ]);
      const effectiveIdentityId = String(existing.rows?.[0]?.identity_id || identity.identityId);
      const effectiveIdentity = { ...identity, identityId: effectiveIdentityId };
      await tx.query(`
        INSERT INTO wiki_entity_identities (
          identity_id, entity_type, canonical_key, scope_key,
          canonical_resource_type, canonical_resource_id, status, revision,
          data, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz, $11::timestamptz)
        ON CONFLICT (identity_id) DO UPDATE SET
          canonical_key = EXCLUDED.canonical_key,
          scope_key = EXCLUDED.scope_key,
          canonical_resource_type = EXCLUDED.canonical_resource_type,
          canonical_resource_id = EXCLUDED.canonical_resource_id,
          status = EXCLUDED.status,
          revision = wiki_entity_identities.revision + 1,
          data = EXCLUDED.data,
          updated_at = EXCLUDED.updated_at
        RETURNING identity_id, revision
      `, identityParams(effectiveIdentity));
      for (const alias of aliases) {
        await appendAliasWithClient(tx, remapAliasIdentity(alias, effectiveIdentityId));
      }
      for (const identifier of identifiers) {
        await appendIdentifierWithClient(tx, { ...identifier, identityId: effectiveIdentityId });
      }
      return Result.ok({
        identityId: effectiveIdentityId,
        requestedIdentityId: identity.identityId,
        reusedExistingIdentity: effectiveIdentityId !== identity.identityId,
        aliasCount: aliases.length,
        identifierCount: identifiers.length
      });
    }).catch((error) => Result.fail(error)));
  }

  async findAliasCandidates({ entityType, aliasKey, limit = 20 } = {}) {
    const type = requiredString(entityType, "entityType");
    const key = requiredString(aliasKey, "aliasKey");
    const requestedLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const result = await this.query(`
      SELECT identity.identity_id, identity.entity_type, identity.canonical_key,
             identity.scope_key, identity.canonical_resource_type,
             identity.canonical_resource_id, identity.status, identity.revision,
             identity.data, alias.alias_text, alias.locale, alias.source_type,
             alias.confidence, alias.evidence
      FROM wiki_entity_aliases alias
      JOIN wiki_entity_identities source_identity ON source_identity.identity_id = alias.identity_id
      LEFT JOIN wiki_entity_identity_redirects redirect
        ON redirect.source_identity_id = source_identity.identity_id
      JOIN wiki_entity_identities identity
        ON identity.identity_id = COALESCE(redirect.target_identity_id, source_identity.identity_id)
      WHERE alias.entity_type = $1 AND alias.alias_key = $2
        AND alias.status = 'active' AND identity.status = 'active'
      ORDER BY alias.confidence DESC NULLS LAST, identity.updated_at DESC, identity.identity_id
      LIMIT $3
    `, [type, key, requestedLimit]);
    return (result.rows || []).map(mapCandidate);
  }

  async findIdentifierCandidates({ entityType, identifierType, identifierKey, scopeKey = "", limit = 20 } = {}) {
    const type = requiredString(entityType, "entityType");
    const externalType = requiredString(identifierType, "identifierType");
    const key = requiredString(identifierKey, "identifierKey");
    const requestedLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const result = await this.query(`
      SELECT identity.identity_id, identity.entity_type, identity.canonical_key,
             identity.scope_key, identity.canonical_resource_type,
             identity.canonical_resource_id, identity.status, identity.revision,
             identity.data, identifier.identifier_type, identifier.identifier_value,
             identifier.scope_key AS identifier_scope_key,
             identifier.confidence, identifier.evidence
      FROM wiki_entity_external_identifiers identifier
      JOIN wiki_entity_identities source_identity ON source_identity.identity_id = identifier.identity_id
      LEFT JOIN wiki_entity_identity_redirects redirect
        ON redirect.source_identity_id = source_identity.identity_id
      JOIN wiki_entity_identities identity
        ON identity.identity_id = COALESCE(redirect.target_identity_id, source_identity.identity_id)
      WHERE identifier.entity_type = $1
        AND identifier.identifier_type = $2
        AND identifier.identifier_key = $3
        AND identifier.scope_key = $4
        AND identifier.status = 'active' AND identity.status = 'active'
      ORDER BY identifier.confidence DESC NULLS LAST, identity.updated_at DESC, identity.identity_id
      LIMIT $5
    `, [type, externalType, key, String(scopeKey || ""), requestedLimit]);
    return (result.rows || []).map(mapIdentifierCandidate);
  }

  async recordResolutionDecision(decision = {}) {
    if (!decision?.decisionId) return Result.fail("resolution decision is required");
    const result = await this.query(`
      INSERT INTO wiki_entity_resolution_decisions (
        decision_id, subject_type, subject_id, subject_revision, policy_version,
        decision_fingerprint, outcome, identity_id, confidence, evidence,
        reason, decided_by, decided_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, NULLIF($8, ''), $9, $10::jsonb,
        $11, $12, $13::timestamptz
      )
      ON CONFLICT (subject_type, subject_id, subject_revision, policy_version, decision_fingerprint)
      DO NOTHING
      RETURNING decision_id
    `, decisionParams(decision));
    return Result.ok({
      decisionId: result.rows?.[0]?.decision_id || decision.decisionId,
      appended: Boolean(result.rows?.length)
    });
  }

  async readMetrics() {
    const result = await this.query(`
      WITH identity_counts AS (
        SELECT COUNT(*) FILTER (WHERE status = 'active') AS active_identities
        FROM wiki_entity_identities
      ), alias_counts AS (
        SELECT COUNT(*) FILTER (WHERE status = 'active') AS active_aliases,
               COUNT(DISTINCT (entity_type, alias_key)) FILTER (WHERE status = 'active') AS active_alias_keys
        FROM wiki_entity_aliases
      ), identifier_counts AS (
        SELECT COUNT(*) FILTER (WHERE status = 'active') AS active_external_identifiers
        FROM wiki_entity_external_identifiers
      ), relationship_counts AS (
        SELECT COUNT(*) FILTER (WHERE status = 'active') AS active_relationships,
               COUNT(*) FILTER (WHERE status = 'revoked') AS revoked_relationships
        FROM wiki_entity_relationships
      ), ambiguous_aliases AS (
        SELECT COUNT(*) AS ambiguous_alias_keys
        FROM (
          SELECT entity_type, alias_key
          FROM wiki_entity_aliases
          WHERE status = 'active'
          GROUP BY entity_type, alias_key
          HAVING COUNT(DISTINCT identity_id) > 1
        ) grouped
      ), duplicate_keys AS (
        SELECT COUNT(*) AS duplicate_canonical_groups
        FROM (
          SELECT entity_type, canonical_key
          FROM wiki_entity_identities
          WHERE status = 'active'
          GROUP BY entity_type, canonical_key
          HAVING COUNT(*) > 1
        ) grouped
      ), decisions AS (
        SELECT COUNT(*) AS decisions_total,
               COUNT(*) FILTER (WHERE outcome = 'matched') AS decisions_matched,
               COUNT(*) FILTER (WHERE outcome = 'create_new') AS decisions_create_new,
               COUNT(*) FILTER (WHERE outcome = 'manual_review') AS decisions_manual_review,
               COUNT(*) FILTER (WHERE outcome = 'rejected') AS decisions_rejected
        FROM wiki_entity_resolution_decisions
      )
      SELECT * FROM identity_counts, alias_counts, identifier_counts, relationship_counts,
                    ambiguous_aliases, duplicate_keys, decisions
    `);
    return mapMetrics(result.rows?.[0]);
  }

  async splitIdentityRedirect({
    sourceIdentityId,
    expectedRevision,
    actor = "identity-reviewer",
    reason = "manual identity split",
    decidedAt = new Date().toISOString()
  } = {}) {
    const sourceId = requiredString(sourceIdentityId, "sourceIdentityId");
    const revision = Number(expectedRevision);
    if (!Number.isSafeInteger(revision) || revision < 1) {
      return Result.fail("expectedRevision is required", { code: "IDENTITY_REVISION_REQUIRED" });
    }
    if (typeof this.recordAuditEventWithClient !== "function") {
      return Result.fail("atomic identity audit writer is required");
    }
    return this.withClient((client) => withTransaction(client, async (tx) => {
      const locked = await tx.query(`
        SELECT identity_id, status, revision,
               canonical_resource_type, canonical_resource_id
        FROM wiki_entity_identities
        WHERE identity_id = $1
        FOR UPDATE
      `, [sourceId]);
      const row = locked.rows?.[0];
      if (!row) return rollback(Result.fail("identity not found", { code: "IDENTITY_NOT_FOUND" }));
      if (Number(row.revision) !== revision) {
        return rollback(Result.fail("identity revision conflict", {
          code: "IDENTITY_REVISION_CONFLICT",
          expectedRevision: revision,
          actualRevision: Number(row.revision),
          staleWriteRejected: true
        }));
      }
      const redirect = await tx.query(`
        SELECT target_identity_id
        FROM wiki_entity_identity_redirects
        WHERE source_identity_id = $1
        FOR UPDATE
      `, [sourceId]);
      const targetIdentityId = redirect.rows?.[0]?.target_identity_id;
      if (row.status !== "merged" || !targetIdentityId) {
        return rollback(Result.fail("identity has no active redirect", {
          code: "IDENTITY_REDIRECT_NOT_FOUND"
        }));
      }
      const resourceExists = await readCanonicalResourceExists(tx, {
        resourceType: row.canonical_resource_type,
        resourceId: row.canonical_resource_id
      });
      if (!resourceExists) {
        return rollback(Result.fail("canonical resource must be restored before splitting identity redirect", {
          code: "IDENTITY_SPLIT_RESOURCE_RESTORE_REQUIRED",
          sourceIdentityId: sourceId,
          canonicalResourceType: String(row.canonical_resource_type || ""),
          canonicalResourceId: String(row.canonical_resource_id || ""),
          contentRetained: true
        }));
      }
      await tx.query("DELETE FROM wiki_entity_identity_redirects WHERE source_identity_id = $1", [sourceId]);
      const updated = await tx.query(`
        UPDATE wiki_entity_identities
        SET status = 'active',
            revision = revision + 1,
            data = data - 'redirectIdentityId' - 'redirectResourceId' - 'mergedAt',
            updated_at = $2::timestamptz
        WHERE identity_id = $1
        RETURNING revision
      `, [sourceId, decidedAt]);
      const auditEvent = {
        id: `audit-identity-split-${createHash("sha256").update(`${sourceId}:${revision}`).digest("hex")}`,
        type: "identity.redirect.split",
        at: decidedAt,
        detail: {
          actor,
          reason,
          sourceIdentityId: sourceId,
          previousTargetIdentityId: String(targetIdentityId)
        }
      };
      await this.recordAuditEventWithClient(tx, auditEvent);
      return Result.ok({
        sourceIdentityId: sourceId,
        previousTargetIdentityId: String(targetIdentityId),
        revision: Number(updated.rows?.[0]?.revision || revision + 1),
        auditEventId: auditEvent.id
      });
    }).catch((error) => Result.fail(error)));
  }
}

module.exports = {
  PostgresEntityIdentityStore,
  appendAliasWithClient,
  appendIdentifierWithClient,
  mapCandidate,
  mapIdentifierCandidate,
  mapMetrics
};
