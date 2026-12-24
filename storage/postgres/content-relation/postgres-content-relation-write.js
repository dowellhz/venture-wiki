"use strict";

async function upsertNode(tx, node) {
  await tx.query(`
    INSERT INTO content_relation_nodes
      (id, display_type, canonical_ref_type, canonical_ref_id, label, normalized_key,
       resolution_status, lifecycle_status, data, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, now(), now())
    ON CONFLICT (id) DO UPDATE SET
      display_type = EXCLUDED.display_type,
      canonical_ref_type = EXCLUDED.canonical_ref_type,
      canonical_ref_id = EXCLUDED.canonical_ref_id,
      label = EXCLUDED.label,
      normalized_key = EXCLUDED.normalized_key,
      resolution_status = EXCLUDED.resolution_status,
      lifecycle_status = EXCLUDED.lifecycle_status,
      data = content_relation_nodes.data || EXCLUDED.data,
      updated_at = now()
  `, [
    node.id,
    node.displayType,
    node.canonicalRefType || "",
    node.canonicalRefId || "",
    node.label || "",
    node.normalizedKey || "",
    node.resolutionStatus || "resolved",
    node.lifecycleStatus || "active",
    JSON.stringify(node.data || {})
  ]);
}

async function upsertAssertion(tx, assertion, projectedAt) {
  await tx.query(`
    INSERT INTO content_relation_assertions
      (id, subject_node_id, predicate, object_node_id, owner_type, owner_id, projector_key,
       source_revision, trust_tier, acceptance_mode, lifecycle_status, confidence,
       valid_from, valid_to, scope_key, extractor_version, data, created_at, updated_at)
    VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
       $13, $14, $15, $16, $17::jsonb, $18, $18)
    ON CONFLICT (id) DO UPDATE SET
      source_revision = EXCLUDED.source_revision,
      trust_tier = EXCLUDED.trust_tier,
      acceptance_mode = EXCLUDED.acceptance_mode,
      lifecycle_status = EXCLUDED.lifecycle_status,
      confidence = EXCLUDED.confidence,
      extractor_version = EXCLUDED.extractor_version,
      data = content_relation_assertions.data || EXCLUDED.data,
      updated_at = EXCLUDED.updated_at
  `, [
    assertion.id,
    assertion.subjectNodeId,
    assertion.predicate,
    assertion.objectNodeId,
    assertion.ownerType,
    assertion.ownerId,
    assertion.projectorKey,
    assertion.sourceRevision || "",
    assertion.trustTier,
    assertion.acceptanceMode,
    assertion.lifecycleStatus || "active",
    assertion.confidence,
    assertion.validFrom,
    assertion.validTo,
    assertion.scopeKey || "",
    assertion.extractorVersion || "",
    JSON.stringify(assertion.data || {}),
    projectedAt || new Date().toISOString()
  ]);
}

async function insertEvidence(tx, item) {
  await tx.query(`
    INSERT INTO content_relation_evidence
      (id, assertion_id, evidence_type, source_id, entry_id, section, url, quote,
       content_hash, source_strength, lifecycle_status, data, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11::jsonb, now())
  `, [
    item.id,
    item.assertionId,
    item.evidenceType,
    item.sourceId || "",
    item.entryId || "",
    item.section || "",
    item.url || "",
    item.quote || "",
    item.contentHash || "",
    item.sourceStrength || "",
    JSON.stringify(item.data || {})
  ]);
}

module.exports = {
  insertEvidence,
  upsertAssertion,
  upsertNode
};
