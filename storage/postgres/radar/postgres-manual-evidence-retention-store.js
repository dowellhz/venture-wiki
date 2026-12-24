"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { MANUAL_EVIDENCE_RETENTION_NAMESPACE: NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { validateCandidateSourceCheckpointPatch } = require("../../../shared/radar-candidate-source-checkpoint.js");
function createPostgresManualEvidenceRetentionStore({ withClient }) {
  async function retainManualEvidenceSource(work, patch, reason) {
    const valid = validateCandidateSourceCheckpointPatch(patch);
    if (!valid.ok) return valid;
    if (typeof work?.candidateKey !== "string" || !work.candidateKey.trim() || work.candidateKey.length > 1024
      || typeof work.leaseId !== "string" || !work.leaseId.trim() || work.leaseId.length > 1024
      || !Number.isSafeInteger(work.version) || work.version < 1) {
      return Result.fail("来源保留缺少原执行身份", { code: "RADAR_SOURCE_RETENTION_IDENTITY_REQUIRED" });
    }
    const snapshot = valid.patch.sourceTextSnapshot;
    const id = `${NAMESPACE}:${createHash("sha256").update(JSON.stringify([work.candidateKey, snapshot.ref, snapshot.digest])).digest("hex")}`;
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`${NAMESPACE}:${work.candidateKey}`]);
      const existing = (await tx.query("SELECT owner_id,data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [id])).rows[0];
      if (existing) {
        if (existing.owner_id !== work.candidateKey || ["version", "ref", "digest", "byteSize"].some(key => existing.data?.sourceSnapshot?.[key] !== snapshot[key])) {
          return Result.fail("来源保留记录冲突", { code: "RADAR_SOURCE_RETENTION_CONFLICT" });
        }
        return Result.ok({ retained: true, receipt: existing.data, replayed: true });
      }
      const count = await tx.query("SELECT count(*) FROM wiki_pipeline_stage_checkpoints WHERE namespace=$1 AND owner_id=$2", [NAMESPACE, work.candidateKey]);
      if (Number(count.rows[0].count) >= 64) return Result.fail("独立来源保留数量已达上限", { code: "RADAR_SOURCE_RETENTION_FULL" });
      const receipt = { version: 1, id, candidateKey: work.candidateKey, sourceSnapshot: snapshot,
        execution: { leaseId: work.leaseId, version: work.version }, reason: String(reason || "来源阶段未确认").slice(0, 500) };
      await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
        VALUES($1,$2,'radar_candidate',$3,'completed',$4,1)`, [id, NAMESPACE, work.candidateKey, JSON.stringify(receipt)]);
      return Result.ok({ retained: true, receipt, replayed: false });
    }));
  }
  async function listManualEvidenceRetainedSources({ candidateKey = "", afterId = "", limit = 20 } = {}) {
    if (typeof candidateKey !== "string" || candidateKey.length > 1024
      || (afterId !== "" && !validRetentionId(afterId)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return Result.fail("保留来源查询参数无效", { code: "RADAR_SOURCE_RETENTION_QUERY_INVALID" });
    }
    return withClient(async client => {
      const result = await client.query(`SELECT task_id,owner_id,data FROM wiki_pipeline_stage_checkpoints
        WHERE namespace=$1 AND owner_type='radar_candidate' AND ($2='' OR owner_id=$2)
          AND task_id>$3 ORDER BY task_id LIMIT $4`, [NAMESPACE, candidateKey, afterId, limit + 1]);
      const page = result.rows.slice(0, limit);
      if (page.some(row => row.data?.id !== row.task_id || row.data?.candidateKey !== row.owner_id)) {
        return Result.fail("保留来源记录身份冲突", { code: "RADAR_SOURCE_RETENTION_CONFLICT" });
      }
      return Result.ok({ receipts: page.map(row => row.data), nextCursor: result.rows.length > limit ? page.at(-1).task_id : null, readOnly: true });
    });
  }
  async function readManualEvidenceRetainedSource(id) {
    if (!validRetentionId(id)) return Result.fail("保留来源 ID 无效", { code: "RADAR_SOURCE_RETENTION_QUERY_INVALID" });
    return withClient(async client => {
      const result = await client.query(`SELECT task_id,owner_id,data FROM wiki_pipeline_stage_checkpoints
        WHERE namespace=$1 AND owner_type='radar_candidate' AND task_id=$2`, [NAMESPACE, id]);
      const row = result.rows[0];
      if (!row) return Result.fail("保留来源不存在", { code: "RADAR_RETAINED_SOURCE_UNAVAILABLE" });
      if (row.data?.id !== row.task_id || row.data?.candidateKey !== row.owner_id) {
        return Result.fail("保留来源记录身份冲突", { code: "RADAR_SOURCE_RETENTION_CONFLICT" });
      }
      return Result.ok({ receipt: row.data, readOnly: true });
    });
  }
  return { retainManualEvidenceSource, listManualEvidenceRetainedSources, readManualEvidenceRetainedSource };
}
function validRetentionId(id) {
  return typeof id === "string" && new RegExp(`^${NAMESPACE}:[a-f0-9]{64}$`).test(id);
}
module.exports = { createPostgresManualEvidenceRetentionStore };
