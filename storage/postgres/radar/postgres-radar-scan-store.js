"use strict";

const { isDeepStrictEqual } = require("node:util");
const { Result } = require("../../../shared/result.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const {
  radarCandidateKey, insertRadarCandidateWithClient, upsertRadarRunWithClient
} = require("./postgres-financing-radar-state-projection.js");

function createPostgresRadarScanStore({ withClient, patchCandidate, metaStore, options } = {}) {
  async function writeFinancingRadarScan({ expectedCandidates = [], candidates = [], run, lookbackDays, executionLease } = {}) {
    if (!executionLease?.jobId || !executionLease?.leaseId || run?.id !== `financing_radar_run:${executionLease.jobId}`) {
      return Result.fail("扫描提交必须绑定持久化任务与执行租约", { code: "RADAR_SCAN_EXECUTION_LOST" });
    }
    return withClient(client => withTransaction(client, async tx => {
      const meta = await metaStore.readMetaWithClient(tx, { lock: true });
      await assertScanExecution(tx, executionLease, run);
      const insertedRun = await upsertRadarRunWithClient(tx, run, 0, {
        ...options, insertOnly: true, advanceFailedAttempt: Number(run.executionAttempt || 0) > 0
      });
      if (!insertedRun) return Result.ok({ replayed: true, runId: run.id });
      const snapshots = new Map(expectedCandidates.map(candidate => [radarCandidateKey(candidate, options), candidate]));
      const counts = { inserted: 0, updated: 0, unchanged: 0, conflicts: 0 };
      const ordered = candidates.slice().sort((a, b) => radarCandidateKey(a, options).localeCompare(radarCandidateKey(b, options)));
      for (const candidate of ordered) {
        const key = radarCandidateKey(candidate, options);
        const snapshot = snapshots.get(key);
        if (!snapshot) {
          const inserted = await insertRadarCandidateWithClient(tx, candidate, 0, { ...options, insertOnly: true });
          counts[inserted ? "inserted" : "conflicts"] += 1;
          continue;
        }
        const patch = Object.fromEntries(Object.entries(candidate)
          .filter(([field, value]) => field !== "storageKey" && !isDeepStrictEqual(snapshot[field], value)));
        if (!Object.keys(patch).length) {
          counts.unchanged += 1;
          continue;
        }
        const updated = await patchCandidate(tx, snapshot, patch);
        counts[updated ? "updated" : "conflicts"] += 1;
      }
      // Omitted candidates are retained: scan limits are not deletion authority.
      const persistedRun = { ...insertedRun, persistence: counts };
      await upsertRadarRunWithClient(tx, persistedRun, 0, options);
      await metaStore.writeMetaWithClient(tx, {
        ...meta, updatedAt: run.at, lookbackDays
      });
      await tx.query(`DELETE FROM wiki_financing_radar_runs WHERE run_key NOT IN (
        SELECT run_key FROM wiki_financing_radar_runs ORDER BY started_at DESC NULLS LAST, run_key DESC LIMIT 50
      )`);
      await assertScanExecution(tx, executionLease, run);
      return Result.ok({ runId: run.id, ...counts });
    })).catch(error => {
      if (error.code === "RADAR_SCAN_EXECUTION_LOST") return Result.fail(error, { code: error.code });
      throw error;
    });
  }
  return { writeFinancingRadarScan };
}

async function assertScanExecution(tx, executionLease, run) {
  const owned = await lockJobExecutionWithClient(tx, executionLease);
  const type = owned.ok ? await tx.query("SELECT job_type, checkpoint FROM wiki_jobs WHERE id=$1", [executionLease.jobId]) : null;
  const attempt = type?.rows?.[0]?.checkpoint?.scanExecution?.attempts ?? 0;
  if (!owned.ok || type.rows?.[0]?.job_type !== "financing-radar-scan"
    || !Number.isSafeInteger(attempt) || attempt < 0 || attempt > 3 || (run.executionAttempt ?? 0) !== attempt) {
    // Throw inside the transaction: a late expiry must roll back earlier candidate and metadata writes.
    throw Object.assign(new Error(owned.error || "扫描执行所有权失效"), { code: "RADAR_SCAN_EXECUTION_LOST" });
  }
}

module.exports = { createPostgresRadarScanStore };
