"use strict";

const { withRelationExecutionTransaction } = require("./postgres-relation-execution-guard.js");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const {
  insertEvidence,
  upsertAssertion,
  upsertNode
} = require("./postgres-content-relation-write.js");

function createPostgresRelationCandidateRepository({ postgresWikiStore } = {}) {
  async function saveCandidates(candidates = [], context = {}) {
    if (!postgresWikiStore?.withClient) return Result.fail("content relation repository requires Postgres");
    const values = Array.isArray(candidates) ? candidates : [];
    const first = values[0] || context;
    return withRelationExecutionTransaction(postgresWikiStore, context.relationExecution,
      { ...first, ownerUpdatedAt: context.ownerUpdatedAt }, async (tx) => {
      if (!first.ownerType || !first.ownerId || !first.projectorKey) {
        return rollback(Result.fail("relation candidate owner context is required"));
      }
      if (values.some(value => value.ownerType !== first.ownerType || value.ownerId !== first.ownerId
        || value.projectorKey !== first.projectorKey || value.sourceRevision !== first.sourceRevision)) {
        return rollback(Result.fail("relation candidate batch crosses projection ownership"));
      }
      await tx.query(`
        UPDATE content_relation_candidates
        SET status = 'superseded', updated_at = now()
        WHERE owner_type = $1 AND owner_id = $2 AND projector_key = $3
          AND status = 'pending' AND source_revision <> $4
      `, [first.ownerType, first.ownerId, first.projectorKey, first.sourceRevision]);
      if (!values.length) return Result.ok({ saved: 0, candidateIds: [] });
      const saved = [];
      for (const candidate of values) {
        const result = await tx.query(`
          INSERT INTO content_relation_candidates
            (id, owner_type, owner_id, projector_key, predicate, candidate_type, status,
             source_revision, proposed_assertion, resolution_candidates, reason, created_by,
             reviewed_by, reviewed_at, data, created_at, updated_at)
          VALUES
            ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12,
             '', NULL, $13::jsonb, now(), now())
          ON CONFLICT (id) DO UPDATE SET
            proposed_assertion = EXCLUDED.proposed_assertion,
            resolution_candidates = EXCLUDED.resolution_candidates,
            reason = EXCLUDED.reason,
            data = content_relation_candidates.data || EXCLUDED.data,
            updated_at = now()
          WHERE content_relation_candidates.status = 'pending'
          RETURNING id
        `, [
          candidate.id, candidate.ownerType, candidate.ownerId, candidate.projectorKey,
          candidate.predicate, candidate.candidateType, candidate.status || "pending",
          candidate.sourceRevision, JSON.stringify(candidate.proposedAssertion || {}),
          JSON.stringify(candidate.resolutionCandidates || []), candidate.reason || "",
          candidate.createdBy || "", JSON.stringify(candidate.data || {})
        ]);
        if (result.rows?.[0]?.id) saved.push(result.rows[0].id);
      }
      return Result.ok({ saved: saved.length, candidateIds: saved });
    });
  }

  async function listCandidates({
    status = "pending",
    ownerType = "",
    ownerId = "",
    projectorKey = "",
    excludePredicates = [],
    limit = 50
  } = {}) {
    const excluded = (Array.isArray(excludePredicates) ? excludePredicates : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    const result = await postgresWikiStore.query(`
      SELECT *
      FROM content_relation_candidates
      WHERE ($1 = '' OR status = $1)
        AND ($2 = '' OR owner_type = $2)
        AND ($3 = '' OR owner_id = $3)
        AND ($4 = '' OR projector_key = $4)
        AND (cardinality($5::text[]) = 0 OR predicate <> ALL($5::text[]))
      ORDER BY updated_at DESC, id
      LIMIT $6
    `, [
      String(status || "").trim(),
      String(ownerType || "").trim(),
      String(ownerId || "").trim(),
      String(projectorKey || "").trim(),
      excluded,
      Math.max(1, Math.min(Number(limit || 50), 200))
    ]);
    return (result.rows || []).map(mapCandidateRow);
  }

  async function getCandidate(candidateId) {
    const result = await postgresWikiStore.query(`
      SELECT * FROM content_relation_candidates WHERE id = $1 LIMIT 1
    `, [String(candidateId || "").trim()]);
    return mapCandidateRow(result.rows?.[0] || {});
  }

  async function reviewCandidate(candidateId, transition) {
    if (!postgresWikiStore?.withClient) return Result.fail("content relation repository requires Postgres");
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      const selected = await tx.query(`
        SELECT * FROM content_relation_candidates WHERE id = $1 FOR UPDATE
      `, [candidateId]);
      const candidate = mapCandidateRow(selected.rows?.[0] || {});
      if (!candidate.id) return rollback(Result.fail("Relation candidate not found"));
      if (candidate.status !== transition.fromStatus) {
        return rollback(Result.fail("Relation candidate status changed"));
      }
      if (candidate.ownerType === "wiki_entry" && transition.status === "confirmed") {
        const ownerUpdatedAt = String(candidate.data?.ownerUpdatedAt || "").trim();
        const owner = await tx.query(`
          SELECT id FROM wiki_entries
          WHERE id = $1 AND updated_at = NULLIF($2, '')::timestamptz
          FOR KEY SHARE
        `, [candidate.ownerId, ownerUpdatedAt]);
        if (!owner.rows?.length) {
          return rollback(Result.fail("Relation candidate source snapshot is stale", {
            code: "SOURCE_SNAPSHOT_STALE"
          }));
        }
        const targetEntryId = String(candidate.data?.targetEntryId || "").trim();
        const targetUpdatedAt = String(candidate.data?.targetUpdatedAt || "").trim();
        if (targetEntryId) {
          const target = await tx.query(`
            SELECT id FROM wiki_entries
            WHERE id = $1
              AND status = '已发布'
              AND updated_at = NULLIF($2, '')::timestamptz
            FOR KEY SHARE
          `, [targetEntryId, targetUpdatedAt]);
          if (!target.rows?.length) {
            return rollback(Result.fail("Relation candidate target snapshot is stale", {
              code: "TARGET_SNAPSHOT_STALE"
            }));
          }
        }
      }
      if (transition.status === "confirmed") await confirmCandidate(tx, candidate, transition);
      if (transition.status === "revoked") {
        await tx.query(`
          UPDATE content_relation_assertions
          SET lifecycle_status = 'retracted', updated_at = now()
          WHERE id = $1
        `, [candidate.proposedAssertion?.assertion?.id || ""]);
      }
      const updated = await tx.query(`
        UPDATE content_relation_candidates
        SET status = $2, reviewed_by = $3, reviewed_at = $4, updated_at = now()
        WHERE id = $1
        RETURNING *
      `, [candidateId, transition.status, transition.reviewedBy, transition.reviewedAt]);
      return Result.ok({ candidate: mapCandidateRow(updated.rows?.[0] || {}) });
    }));
  }

  return {
    getCandidate,
    listCandidates,
    reviewCandidate,
    saveCandidates
  };
}

async function confirmCandidate(tx, candidate, transition) {
  const proposal = candidate.proposedAssertion || {};
  for (const node of proposal.nodes || []) await upsertNode(tx, node);
  if (!proposal.assertion) throw new Error("Relation candidate has no assertion");
  await tx.query("DELETE FROM content_relation_evidence WHERE assertion_id = $1", [proposal.assertion.id]);
  await upsertAssertion(tx, {
    ...proposal.assertion,
    acceptanceMode: transition.acceptanceMode || "manual_confirmed",
    lifecycleStatus: "active"
  }, transition.reviewedAt);
  for (const evidence of proposal.evidence || []) await insertEvidence(tx, evidence);
}

function mapCandidateRow(row = {}) {
  return {
    id: row.id || "",
    ownerType: row.owner_type || "",
    ownerId: row.owner_id || "",
    projectorKey: row.projector_key || "",
    predicate: row.predicate || "",
    candidateType: row.candidate_type || "",
    status: row.status || "",
    sourceRevision: row.source_revision || "",
    proposedAssertion: row.proposed_assertion || {},
    resolutionCandidates: Array.isArray(row.resolution_candidates) ? row.resolution_candidates : [],
    reason: row.reason || "",
    createdBy: row.created_by || "",
    reviewedBy: row.reviewed_by || "",
    reviewedAt: row.reviewed_at || null,
    data: row.data || {},
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

module.exports = {
  createPostgresRelationCandidateRepository,
  mapCandidateRow
};
