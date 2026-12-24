"use strict";
const { materialIndexSourceVersion } = require("../../../ingest/material/material-index-source-version.js");
const { isDeepStrictEqual } = require("node:util");
const { planMaterialIndexState } = require("../../../ingest/material/material-index-state-transition.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");

function createPostgresSourceIndexStateStore({ withClient, stableHash }) {
  async function writeSourceVectorIndexState(sourceId, vectorIndex, executionLease) {
    if (!sourceId || !executionLease?.jobId || !executionLease?.leaseId || vectorIndex?.sourceId !== sourceId
      || !/^[a-f0-9]{64}$/.test(vectorIndex?.sourceVersion || "")
      || vectorIndex?.jobId !== executionLease.jobId || !["running", "succeeded", "failed", "skipped"].includes(vectorIndex?.status)) {
      return Result.fail("索引状态缺少匹配的任务与执行凭据", { code: "INDEX_STATE_IDENTITY_REQUIRED" });
    }
    try {
      vectorIndex = JSON.parse(JSON.stringify(vectorIndex));
      return await withClient(client => withTransaction(client, async (tx, { rollback }) => {
        const target = await lockTarget(tx, sourceId, vectorIndex, executionLease);
        if (!target.ok) return rollback(target);
        const current = target.source;
        const transition = planMaterialIndexState(current.vectorIndex, vectorIndex, executionLease);
        if (!transition.ok) return rollback(transition);
        if (transition.replayed) return Result.ok({ sourceId, replayed: true });
        const next = { ...current, vectorIndex: transition.state };
        const written = await tx.query(`UPDATE wiki_sources_core
          SET data=jsonb_set(data,'{vectorIndex}',$2::jsonb,true), content_hash=$3, synced_at=now()
          WHERE id=$1 RETURNING id`, [sourceId, JSON.stringify(transition.state), stableHash(next)]);
        if (written.rowCount !== 1) return rollback(Result.fail("索引状态写入未确认", { code: "INDEX_STATE_WRITE_UNCONFIRMED" }));
        const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
        if (!stillOwned.ok) return rollback(stillOwned);
        return Result.ok({ sourceId });
      }));
    } catch (error) {
      return confirmStoredState(sourceId, vectorIndex, executionLease, error);
    }
  }
  async function confirmStoredState(sourceId, vectorIndex, executionLease, originalError) {
    try {
      return await withClient(client => withTransaction(client, async (tx, { rollback }) => {
        const target = await lockTarget(tx, sourceId, vectorIndex, executionLease);
        if (!target.ok) return rollback(target);
        const expected = { ...vectorIndex, executionLeaseId: executionLease.leaseId };
        if (!isDeepStrictEqual(target.source.vectorIndex, expected)) {
          return rollback(Result.fail(originalError, { code: "INDEX_STATE_WRITE_UNCONFIRMED" }));
        }
        return Result.ok({ sourceId, confirmedByRead: true });
      }));
    } catch (error) {
      return Result.fail(error, { code: "INDEX_STATE_WRITE_UNCONFIRMED" });
    }
  }

  async function lockTarget(tx, sourceId, vectorIndex, executionLease) {
    const owned = await lockJobExecutionWithClient(tx, executionLease);
    if (!owned.ok) return owned;
    const job = (await tx.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [executionLease.jobId])).rows?.[0];
    if (job?.job_type !== "material-vector-index" || job.payload?.sourceId !== sourceId
      || job.payload?.archivePath !== vectorIndex.archivePath) {
      return Result.fail("索引任务目标已变化", { code: "INDEX_STATE_TARGET_CHANGED" });
    }
    const current = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=$1 FOR UPDATE", [sourceId])).rows?.[0]?.data;
    if (!current || current.id !== sourceId || (current.archivePath && current.archivePath !== vectorIndex.archivePath)) {
      return Result.fail("索引来源已删除或归档路径变化", { code: "INDEX_STATE_TARGET_CHANGED" });
    }
    if (materialIndexSourceVersion(current) !== vectorIndex.sourceVersion) {
      return Result.fail("索引依赖的来源版本已变化", { code: "INDEX_STATE_SOURCE_CHANGED" });
    }
    const beforeWrite = await lockJobExecutionWithClient(tx, executionLease);
    if (!beforeWrite.ok) return beforeWrite;
    return Result.ok({ source: current });
  }
  return { writeSourceVectorIndexState };
}
module.exports = { createPostgresSourceIndexStateStore };
