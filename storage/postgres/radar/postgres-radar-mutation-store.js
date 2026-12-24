"use strict";

const { isDeepStrictEqual } = require("node:util");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { radarCandidateKey, stripFinancingRadarArrays } = require("./postgres-financing-radar-state-projection.js");

function createPostgresRadarMutationStore({ withClient, patchCandidate, metaStore, options } = {}) {
  async function commitFinancingRadarMutation({ expectedRadar = {}, nextRadar = {}, requireTerminalBinding = false } = {}) {
    const original = new Map((expectedRadar.candidates || []).map(candidate => [radarCandidateKey(candidate, options), candidate]));
    const next = new Map((nextRadar.candidates || []).map(candidate => [radarCandidateKey(candidate, options), candidate]));
    if (original.size !== next.size || [...original.keys()].some(key => !next.has(key))) {
      return Result.fail("管理操作不能增加或删除候选记录，请使用发现或归档操作", { code: "RADAR_MUTATION_RECORD_SET_CHANGED" });
    }
    const changes = [...original].filter(([key, candidate]) => !isDeepStrictEqual(candidate, next.get(key)))
      .sort(([left], [right]) => left.localeCompare(right));
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const meta = await metaStore.readMetaWithClient(tx, { lock: true });
      const expectedMeta = stripFinancingRadarArrays(expectedRadar);
      const nextMeta = stripFinancingRadarArrays(nextRadar);
      const fields = [...new Set([...Object.keys(expectedMeta), ...Object.keys(nextMeta)])]
        .filter(field => field !== "updatedAt" && !isDeepStrictEqual(expectedMeta[field], nextMeta[field]));
      if (fields.some(field => !isDeepStrictEqual(meta[field], expectedMeta[field]))) return rollback(conflict());
      const jobIds = [...new Set(changes.map(([, candidate]) => candidate.autoIngestJobId).filter(Boolean))].sort();
      if (requireTerminalBinding && changes.some(([, candidate]) => !candidate.autoIngestJobId)) {
        return rollback(Result.fail("自动恢复需要明确的历史任务绑定", { code: "RADAR_CANDIDATE_JOB_UNCONFIRMED" }));
      }
      const grants = changes.filter(([key, candidate]) => candidate.autoIngestHistoricalGrant === undefined
        && next.get(key).autoIngestHistoricalGrant !== undefined);
      if (jobIds.length || grants.length) {
        const taskIds = grants.map(([key]) => next.get(key).autoIngestTaskId).filter(Boolean);
        const candidateKeys = grants.map(([key]) => key);
        const jobs = await tx.query(`SELECT id, status FROM wiki_jobs
          WHERE id = ANY($1::text[]) OR (status IN ('queued', 'running') AND (
            payload #>> '{radarTask,taskId}' = ANY($2::text[])
            OR payload #>> '{radarTask,candidateKey}' = ANY($3::text[])
          )) ORDER BY id FOR UPDATE`, [jobIds, taskIds, candidateKeys]);
        if (jobs.rows.some(job => ["queued", "running"].includes(job.status))) {
          return rollback(Result.fail("候选仍有关联活跃任务，请等待任务结束或通过任务恢复入口处理", { code: "RADAR_CANDIDATE_JOB_ACTIVE" }));
        }
        if (requireTerminalBinding && jobIds.some(id => !jobs.rows.some(job => job.id === id
          && ["completed", "failed", "cancelled"].includes(job.status)))) {
          return rollback(Result.fail("历史任务终态无法确认，保留候选等待核对", { code: "RADAR_CANDIDATE_JOB_UNCONFIRMED" }));
        }
      }
      for (const [key, candidate] of changes) {
        const replacement = next.get(key);
        const removed = Object.keys(candidate).filter(field => field !== "storageKey" && !Object.hasOwn(replacement, field));
        const patch = Object.fromEntries(Object.entries(replacement)
          .filter(([field, value]) => field !== "storageKey" && !isDeepStrictEqual(candidate[field], value)));
        for (const field of removed) patch[field] = null;
        if (!await patchCandidate(tx, candidate, patch, removed)) return rollback(conflict());
      }
      if (changes.length || fields.length) {
        const merged = { ...meta, updatedAt: nextMeta.updatedAt || meta.updatedAt };
        for (const field of fields) {
          if (Object.hasOwn(nextMeta, field)) merged[field] = nextMeta[field];
          else delete merged[field];
        }
        await metaStore.writeMetaWithClient(tx, merged);
      }
      return Result.ok({ changed: changes.length });
    }));
  }
  return { commitFinancingRadarMutation };
}

function conflict() {
  return Result.fail("候选或关联配置已变化，请刷新后重新操作", { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
}

module.exports = { createPostgresRadarMutationStore };
