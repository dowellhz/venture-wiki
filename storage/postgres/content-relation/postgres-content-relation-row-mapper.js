"use strict";

function mapRelationRow(row = {}) {
  return {
    id: row.id,
    predicate: row.predicate,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    projectorKey: row.projector_key,
    sourceRevision: row.source_revision,
    trustTier: row.trust_tier,
    acceptanceMode: row.acceptance_mode,
    lifecycleStatus: row.lifecycle_status,
    confidence: row.confidence == null ? null : Number(row.confidence),
    validFrom: row.valid_from,
    validTo: row.valid_to,
    scopeKey: row.scope_key || "",
    subject: {
      id: row.subject_node_id,
      type: row.subject_display_type,
      label: row.subject_label,
      refType: row.subject_ref_type,
      refId: row.subject_ref_id,
      lifecycleStatus: row.subject_lifecycle_status
    },
    object: {
      id: row.object_node_id,
      type: row.object_display_type,
      label: row.object_label,
      refType: row.object_ref_type,
      refId: row.object_ref_id,
      lifecycleStatus: row.object_lifecycle_status
    },
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    data: row.data || {}
  };
}

module.exports = { mapRelationRow };
