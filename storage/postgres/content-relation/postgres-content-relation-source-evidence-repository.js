"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresContentRelationSourceEvidenceRepository({ postgresWikiStore } = {}) {
  async function setSourceEvidenceStatus(sourceId, status) {
    const id = String(sourceId || "").trim();
    const nextStatus = status === "active" ? "active" : "invalid";
    if (!id) return Result.fail("sourceId is required");
    if (!postgresWikiStore?.withClient) return Result.fail("content relation repository requires Postgres");
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      const evidence = await tx.query(`
        UPDATE content_relation_evidence
        SET lifecycle_status = $2,
            data = data || $3::jsonb
        WHERE source_id = $1 AND lifecycle_status <> $2
        RETURNING assertion_id
      `, [
        id,
        nextStatus,
        JSON.stringify(nextStatus === "active"
          ? { sourceRestored: true }
          : { sourceInvalidated: true })
      ]);
      const assertionIds = Array.from(new Set((evidence.rows || [])
        .map((row) => row.assertion_id)
        .filter(Boolean)));
      const assertions = await updateAssertionsForEvidenceStatus(tx, assertionIds, nextStatus);
      return Result.ok({
        sourceId: id,
        status: nextStatus,
        evidenceChanged: evidence.rows?.length || 0,
        assertionsChanged: assertions.rows?.length || 0,
        owners: (assertions.rows || []).map((row) => ({
          ownerType: row.owner_type,
          ownerId: row.owner_id
        }))
      });
    }));
  }

  return { setSourceEvidenceStatus };
}

async function updateAssertionsForEvidenceStatus(tx, assertionIds, status) {
  if (!assertionIds.length) return { rows: [] };
  if (status === "invalid") {
    return tx.query(`
      UPDATE content_relation_assertions assertion
      SET lifecycle_status = 'retracted',
          data = assertion.data || '{"sourceInvalidated":true}'::jsonb,
          updated_at = now()
      WHERE assertion.id = ANY($1::text[])
        AND assertion.lifecycle_status = 'active'
        AND NOT EXISTS (
          SELECT 1
          FROM content_relation_evidence item
          WHERE item.assertion_id = assertion.id
            AND item.lifecycle_status = 'active'
        )
      RETURNING assertion.id, assertion.owner_type, assertion.owner_id
    `, [assertionIds]);
  }
  return tx.query(`
    UPDATE content_relation_assertions assertion
    SET lifecycle_status = 'active',
        data = assertion.data - 'sourceInvalidated',
        updated_at = now()
    WHERE assertion.id = ANY($1::text[])
      AND assertion.lifecycle_status = 'retracted'
      AND assertion.data->>'sourceInvalidated' = 'true'
      AND EXISTS (
        SELECT 1
        FROM content_relation_evidence item
        WHERE item.assertion_id = assertion.id
          AND item.lifecycle_status = 'active'
      )
    RETURNING assertion.id, assertion.owner_type, assertion.owner_id
  `, [assertionIds]);
}

module.exports = { createPostgresContentRelationSourceEvidenceRepository };
