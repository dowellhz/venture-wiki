"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresRelationFeedbackStore({ query } = {}) {
  async function upsertRelationFeedback(feedback = {}) {
    const result = await query(`
      INSERT INTO wiki_relation_feedback
        (id, relation_id, owner_ref_type, owner_ref_id, decision, reason, actor, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
      ON CONFLICT (actor, relation_id) DO UPDATE SET
        owner_ref_type = EXCLUDED.owner_ref_type,
        owner_ref_id = EXCLUDED.owner_ref_id,
        decision = EXCLUDED.decision,
        reason = EXCLUDED.reason,
        status = EXCLUDED.status,
        updated_at = EXCLUDED.updated_at
      RETURNING *
    `, [
      feedback.id, feedback.relationId, feedback.ownerRefType, feedback.ownerRefId,
      feedback.decision, feedback.reason, feedback.actor, feedback.status, feedback.createdAt
    ]);
    return Result.ok({ feedback: mapFeedbackRow(result?.rows?.[0] || {}) });
  }

  async function listRelationFeedback({
    ownerRefType = "",
    ownerRefId = "",
    status = "",
    limit = 100
  } = {}) {
    const params = [];
    const filters = [];
    if (ownerRefType) {
      params.push(ownerRefType);
      filters.push(`owner_ref_type = $${params.length}`);
    }
    if (ownerRefId) {
      params.push(ownerRefId);
      filters.push(`owner_ref_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      filters.push(`status = $${params.length}`);
    }
    params.push(Math.min(200, Math.max(1, Number(limit || 100))));
    const result = await query(`
      SELECT *
      FROM wiki_relation_feedback
      ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
      ORDER BY updated_at DESC, id
      LIMIT $${params.length}
    `, params);
    return (result?.rows || []).map(mapFeedbackRow);
  }

  return { upsertRelationFeedback, listRelationFeedback };
}

function mapFeedbackRow(row = {}) {
  return {
    id: row.id || "",
    relationId: row.relation_id || "",
    ownerRefType: row.owner_ref_type || "",
    ownerRefId: row.owner_ref_id || "",
    decision: row.decision || "",
    reason: row.reason || "",
    actor: row.actor || "",
    status: row.status || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

module.exports = {
  createPostgresRelationFeedbackStore,
  mapFeedbackRow
};
