"use strict";

function createPostgresRelationLintSnapshotRepository({ postgresWikiStore } = {}) {
  async function readLintRelationRecords({ entryIds = [] } = {}) {
    const ids = uniqueIds(entryIds);
    if (!ids.length || !postgresWikiStore?.query) return { relations: [], candidates: [] };
    const [relations, candidates] = await Promise.all([
      postgresWikiStore.query(`
        SELECT
          assertion.id,
          assertion.predicate,
          assertion.owner_type,
          assertion.owner_id,
          assertion.projector_key,
          assertion.source_revision,
          assertion.lifecycle_status,
          assertion.data,
          subject.display_type AS subject_type,
          subject.canonical_ref_type AS subject_ref_type,
          subject.canonical_ref_id AS subject_ref_id,
          subject.lifecycle_status AS subject_lifecycle_status,
          object.display_type AS object_type,
          object.canonical_ref_type AS object_ref_type,
          object.canonical_ref_id AS object_ref_id,
          object.lifecycle_status AS object_lifecycle_status
        FROM content_relation_assertions assertion
        JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
        JOIN content_relation_nodes object ON object.id = assertion.object_node_id
        WHERE assertion.lifecycle_status = 'active'
          AND (
            (subject.canonical_ref_type = 'wiki_entry' AND subject.canonical_ref_id = ANY($1::text[]))
            OR
            (object.canonical_ref_type = 'wiki_entry' AND object.canonical_ref_id = ANY($1::text[]))
          )
      `, [ids]),
      postgresWikiStore.query(`
        SELECT id, owner_id, projector_key, predicate, candidate_type, source_revision,
          proposed_assertion, reason, data, updated_at
        FROM content_relation_candidates
        WHERE owner_type = 'wiki_entry'
          AND owner_id = ANY($1::text[])
          AND status = 'pending'
        ORDER BY updated_at DESC, id
      `, [ids])
    ]);
    return {
      relations: (relations.rows || []).map(mapRelation),
      candidates: (candidates.rows || []).map(mapCandidate)
    };
  }

  async function retractEntryAssertionsByIds({ entryId, assertionIds = [] } = {}) {
    const ids = uniqueIds(assertionIds);
    if (!ids.length) return { ok: true, retracted: 0 };
    const result = await postgresWikiStore.query(`
      UPDATE content_relation_assertions assertion
      SET lifecycle_status = 'retracted', updated_at = now()
      WHERE assertion.id = ANY($2::text[])
        AND assertion.lifecycle_status = 'active'
        AND EXISTS (
          SELECT 1
          FROM content_relation_nodes node
          WHERE node.id IN (assertion.subject_node_id, assertion.object_node_id)
            AND node.canonical_ref_type = 'wiki_entry'
            AND node.canonical_ref_id = $1
        )
      RETURNING assertion.id
    `, [String(entryId || "").trim(), ids]);
    return { ok: true, retracted: result.rows?.length || 0 };
  }

  return { readLintRelationRecords, retractEntryAssertionsByIds };
}

function mapRelation(row = {}) {
  return {
    id: row.id || "",
    predicate: row.predicate || "",
    ownerType: row.owner_type || "",
    ownerId: row.owner_id || "",
    projectorKey: row.projector_key || "",
    sourceRevision: row.source_revision || "",
    lifecycleStatus: row.lifecycle_status || "",
    data: row.data || {},
    subject: {
      type: row.subject_type || "",
      refType: row.subject_ref_type || "",
      refId: row.subject_ref_id || "",
      lifecycleStatus: row.subject_lifecycle_status || ""
    },
    object: {
      type: row.object_type || "",
      refType: row.object_ref_type || "",
      refId: row.object_ref_id || "",
      lifecycleStatus: row.object_lifecycle_status || ""
    }
  };
}

function mapCandidate(row = {}) {
  return {
    id: row.id || "",
    ownerId: row.owner_id || "",
    projectorKey: row.projector_key || "",
    predicate: row.predicate || "",
    candidateType: row.candidate_type || "",
    sourceRevision: row.source_revision || "",
    proposedAssertion: row.proposed_assertion || {},
    reason: row.reason || "",
    data: row.data || {},
    updatedAt: row.updated_at || null
  };
}

function uniqueIds(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  createPostgresRelationLintSnapshotRepository,
  mapCandidate,
  mapRelation,
  uniqueIds
};
