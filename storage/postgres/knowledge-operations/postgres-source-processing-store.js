"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresSourceProcessingStore({ query, withClient } = {}) {
  async function recordSourceProcessingAttempts(attempts = []) {
    const records = Array.isArray(attempts) ? attempts.filter((item) => item?.id && item?.ownerId && item?.url) : [];
    if (!records.length) return Result.ok({ recorded: 0 });
    return withClient((client) => withTransaction(client, async (tx) => {
      for (const attempt of records) {
        await tx.query(`
          INSERT INTO wiki_source_processing_attempts
            (id, owner_type, owner_id, source_id, url, status, fetch_status, evaluation_status,
             adoption_status, field_mappings, lineage, error, retry_of, attempt_no, created_at, updated_at)
          VALUES
            ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, $15, $16)
          ON CONFLICT (id) DO UPDATE SET
            source_id = EXCLUDED.source_id,
            status = EXCLUDED.status,
            fetch_status = EXCLUDED.fetch_status,
            evaluation_status = EXCLUDED.evaluation_status,
            adoption_status = EXCLUDED.adoption_status,
            field_mappings = EXCLUDED.field_mappings,
            lineage = EXCLUDED.lineage,
            error = EXCLUDED.error,
            updated_at = EXCLUDED.updated_at
        `, [
          attempt.id, attempt.ownerType, attempt.ownerId, attempt.sourceId, attempt.url,
          attempt.status, attempt.fetchStatus, attempt.evaluationStatus, attempt.adoptionStatus,
          JSON.stringify(attempt.fieldMappings || []), JSON.stringify(attempt.lineage || {}),
          attempt.error, attempt.retryOf, attempt.attemptNo, attempt.createdAt, attempt.updatedAt
        ]);
      }
      return Result.ok({ recorded: records.length });
    }));
  }

  async function listSourceProcessingAttempts({ ownerType = "", ownerId = "", limit = 30 } = {}) {
    const result = await query(`
      SELECT id, owner_type, owner_id, source_id, url, status, fetch_status, evaluation_status,
             adoption_status, field_mappings, lineage, error, retry_of, attempt_no, created_at, updated_at
      FROM wiki_source_processing_attempts
      WHERE owner_type = $1 AND owner_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT $3
    `, [ownerType, ownerId, limit]);
    return (result?.rows || []).map(mapAttemptRow);
  }

  return { recordSourceProcessingAttempts, listSourceProcessingAttempts };
}

function mapAttemptRow(row = {}) {
  return {
    id: row.id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    sourceId: row.source_id || "",
    url: row.url || "",
    status: row.status || "pending",
    fetchStatus: row.fetch_status || "pending",
    evaluationStatus: row.evaluation_status || "pending",
    adoptionStatus: row.adoption_status || "not_adopted",
    fieldMappings: Array.isArray(row.field_mappings) ? row.field_mappings : [],
    lineage: row.lineage && typeof row.lineage === "object" ? row.lineage : {},
    error: row.error || "",
    retryOf: row.retry_of || "",
    attemptNo: Number(row.attempt_no || 1),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

module.exports = { createPostgresSourceProcessingStore, mapAttemptRow };
