"use strict";

const { createHash } = require("node:crypto");

async function readCanonicalResourceExists(client, { resourceType, resourceId } = {}) {
  const tableByResourceType = {
    wiki_entry: "wiki_entries",
    us_company: "wiki_us_companies"
  };
  const table = tableByResourceType[String(resourceType || "")];
  if (!table) return false;
  const result = await client.query(`SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`, [
    requiredString(resourceId, "canonicalResourceId")
  ]);
  return Boolean(result.rows?.length);
}

function remapAliasIdentity(alias = {}, identityId) {
  const effectiveId = requiredString(identityId, "identityId");
  if (alias.identityId === effectiveId) return alias;
  return {
    ...alias,
    aliasId: `alias-${createHash("sha256")
      .update(`${effectiveId}:${requiredString(alias.aliasKey, "aliasKey")}`)
      .digest("hex")}`,
    identityId: effectiveId
  };
}

async function appendIdentifierWithClient(client, identifier = {}) {
  const result = await client.query(`
    INSERT INTO wiki_entity_external_identifiers (
      identifier_id, identity_id, entity_type, identifier_type, identifier_key,
      identifier_value, scope_key, confidence, evidence, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
    ON CONFLICT (entity_type, identifier_type, identifier_key, scope_key) DO UPDATE SET
      identifier_value = EXCLUDED.identifier_value,
      confidence = CASE
        WHEN wiki_entity_external_identifiers.confidence IS NULL AND EXCLUDED.confidence IS NULL THEN NULL
        ELSE GREATEST(
          COALESCE(wiki_entity_external_identifiers.confidence, 0),
          COALESCE(EXCLUDED.confidence, 0)
        )
      END,
      evidence = EXCLUDED.evidence,
      status = EXCLUDED.status,
      updated_at = now()
    WHERE wiki_entity_external_identifiers.identity_id = EXCLUDED.identity_id
    RETURNING identity_id
  `, [
    requiredString(identifier.identifierId, "identifierId"),
    requiredString(identifier.identityId, "identityId"),
    requiredString(identifier.entityType, "entityType"),
    requiredString(identifier.identifierType, "identifierType"),
    requiredString(identifier.identifierKey, "identifierKey"),
    requiredString(identifier.identifierValue, "identifierValue"),
    String(identifier.scopeKey || ""),
    identifier.confidence,
    JSON.stringify(identifier.evidence || {}),
    String(identifier.status || "active")
  ]);
  if (!result.rows?.length) {
    throw new Error("external identifier already belongs to another identity");
  }
}

async function appendAliasWithClient(client, alias = {}) {
  await client.query(`
    INSERT INTO wiki_entity_aliases (
      alias_id, identity_id, entity_type, alias_key, alias_text, locale,
      source_type, confidence, evidence, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
    ON CONFLICT (identity_id, alias_key) DO UPDATE SET
      alias_text = EXCLUDED.alias_text,
      locale = EXCLUDED.locale,
      source_type = EXCLUDED.source_type,
      confidence = EXCLUDED.confidence,
      evidence = EXCLUDED.evidence,
      status = EXCLUDED.status,
      updated_at = now()
  `, [
    requiredString(alias.aliasId, "aliasId"),
    requiredString(alias.identityId, "identityId"),
    requiredString(alias.entityType, "entityType"),
    requiredString(alias.aliasKey, "aliasKey"),
    requiredString(alias.aliasText, "aliasText"),
    String(alias.locale || ""),
    String(alias.sourceType || ""),
    alias.confidence,
    JSON.stringify(alias.evidence || {}),
    String(alias.status || "active")
  ]);
}

function identityParams(identity) {
  return [
    requiredString(identity.identityId, "identityId"),
    requiredString(identity.entityType, "entityType"),
    requiredString(identity.canonicalKey, "canonicalKey"),
    requiredString(identity.scopeKey, "scopeKey"),
    requiredString(identity.canonicalResourceType, "canonicalResourceType"),
    requiredString(identity.canonicalResourceId, "canonicalResourceId"),
    String(identity.status || "active"),
    Number(identity.revision || 1),
    JSON.stringify(identity.data || {}),
    requiredString(identity.createdAt, "createdAt"),
    requiredString(identity.updatedAt, "updatedAt")
  ];
}

function decisionParams(decision) {
  return [
    requiredString(decision.decisionId, "decisionId"),
    requiredString(decision.subjectType, "subjectType"),
    requiredString(decision.subjectId, "subjectId"),
    requiredString(decision.subjectRevision, "subjectRevision"),
    requiredString(decision.policyVersion, "policyVersion"),
    requiredString(decision.decisionFingerprint, "decisionFingerprint"),
    requiredString(decision.outcome, "outcome"),
    String(decision.identityId || ""),
    decision.confidence,
    JSON.stringify(decision.evidence || {}),
    String(decision.reason || ""),
    String(decision.decidedBy || ""),
    requiredString(decision.decidedAt, "decidedAt")
  ];
}

function mapCandidate(row = {}) {
  return {
    identityId: String(row.identity_id || ""),
    entityType: String(row.entity_type || ""),
    canonicalKey: String(row.canonical_key || ""),
    scopeKey: String(row.scope_key || ""),
    canonicalResourceType: String(row.canonical_resource_type || ""),
    canonicalResourceId: String(row.canonical_resource_id || ""),
    status: String(row.status || ""),
    revision: Number(row.revision || 0),
    data: row.data || {},
    matchedAlias: {
      text: String(row.alias_text || ""),
      locale: String(row.locale || ""),
      sourceType: String(row.source_type || ""),
      confidence: row.confidence === null ? null : Number(row.confidence),
      evidence: row.evidence || {}
    }
  };
}

function mapIdentifierCandidate(row = {}) {
  return {
    identityId: String(row.identity_id || ""),
    entityType: String(row.entity_type || ""),
    canonicalKey: String(row.canonical_key || ""),
    scopeKey: String(row.scope_key || ""),
    canonicalResourceType: String(row.canonical_resource_type || ""),
    canonicalResourceId: String(row.canonical_resource_id || ""),
    status: String(row.status || ""),
    revision: Number(row.revision || 0),
    data: row.data || {},
    matchedIdentifier: {
      type: String(row.identifier_type || ""),
      value: String(row.identifier_value || ""),
      scopeKey: String(row.identifier_scope_key || ""),
      confidence: row.confidence === null ? null : Number(row.confidence),
      evidence: row.evidence || {}
    }
  };
}

function mapMetrics(row = {}) {
  const decisionsTotal = Number(row.decisions_total || 0);
  const manualReview = Number(row.decisions_manual_review || 0);
  return {
    activeIdentities: Number(row.active_identities || 0),
    activeAliases: Number(row.active_aliases || 0),
    activeExternalIdentifiers: Number(row.active_external_identifiers || 0),
    activeRelationships: Number(row.active_relationships || 0),
    revokedRelationships: Number(row.revoked_relationships || 0),
    activeAliasKeys: Number(row.active_alias_keys || 0),
    ambiguousAliasKeys: Number(row.ambiguous_alias_keys || 0),
    duplicateCanonicalGroups: Number(row.duplicate_canonical_groups || 0),
    decisions: {
      total: decisionsTotal,
      matched: Number(row.decisions_matched || 0),
      createNew: Number(row.decisions_create_new || 0),
      manualReview,
      rejected: Number(row.decisions_rejected || 0)
    },
    manualReviewRate: decisionsTotal ? manualReview / decisionsTotal : 0
  };
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

module.exports = {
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
};
