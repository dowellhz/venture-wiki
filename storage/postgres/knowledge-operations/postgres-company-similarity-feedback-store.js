"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresCompanySimilarityFeedbackStore({ query } = {}) {
  async function upsertCompanySimilarityFeedback(feedback = {}) {
    const result = await query(`
      INSERT INTO wiki_company_similarity_feedback
        (ref_type, company_a_id, company_b_id, decision, reason, actor, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
      ON CONFLICT (ref_type, company_a_id, company_b_id) DO UPDATE SET
        decision = EXCLUDED.decision,
        reason = EXCLUDED.reason,
        actor = EXCLUDED.actor,
        updated_at = EXCLUDED.updated_at
      RETURNING ref_type, company_a_id, company_b_id, decision, reason, actor, created_at, updated_at
    `, [
      feedback.refType,
      feedback.companyAId,
      feedback.companyBId,
      feedback.decision,
      feedback.reason || "",
      feedback.actor || "",
      feedback.updatedAt
    ]);
    return Result.ok({ feedback: mapFeedbackRow(result?.rows?.[0] || {}) });
  }

  async function listCompanySimilarityFeedback({ refType = "", companyId = "" } = {}) {
    const result = await query(`
      SELECT ref_type, company_a_id, company_b_id, decision, reason, actor, created_at, updated_at
      FROM wiki_company_similarity_feedback
      WHERE ref_type = $1 AND (company_a_id = $2 OR company_b_id = $2)
      ORDER BY updated_at DESC
    `, [refType, companyId]);
    return (result?.rows || []).map((row) => ({
      ...mapFeedbackRow(row),
      candidateId: row.company_a_id === companyId ? row.company_b_id : row.company_a_id
    }));
  }

  return { upsertCompanySimilarityFeedback, listCompanySimilarityFeedback };
}

function mapFeedbackRow(row = {}) {
  return {
    refType: row.ref_type || "",
    companyAId: row.company_a_id || "",
    companyBId: row.company_b_id || "",
    decision: row.decision || "",
    reason: row.reason || "",
    actor: row.actor || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

module.exports = {
  createPostgresCompanySimilarityFeedbackStore,
  mapFeedbackRow
};
