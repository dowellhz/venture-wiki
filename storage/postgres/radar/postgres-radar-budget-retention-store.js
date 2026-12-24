"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { RADAR_MODEL_BUDGET_NAMESPACE, RADAR_JOB_RECOVERY_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { retireModelBudgetCheckpoint } = require("../../../ai/model-budget-retirement.js");
const CURSOR_KEY = "radarModelBudgetRetention:v1";

function createPostgresRadarBudgetRetentionStore({ withClient, stableHash }) {
  function normalize(options = {}) {
    return { minimumAgeMs: options.minimumAgeMs ?? 30 * 86400000, limit: options.limit ?? 100, afterTaskId: options.afterTaskId ?? "" };
  }
  function valid({ minimumAgeMs, limit, afterTaskId }) {
    return Number.isSafeInteger(minimumAgeMs) && minimumAgeMs >= 86400000
      && Number.isSafeInteger(limit) && limit >= 1 && limit <= 1000 && typeof afterTaskId === "string";
  }
  function invalid() { return Result.fail("Invalid budget retention bounds", { code: "RADAR_BUDGET_RETENTION_INVALID" }); }
  function cursorFrom(row) {
    if (!row) return "";
    if (row.value?.version !== 1 || typeof row.value.afterTaskId !== "string") {
      throw Object.assign(new Error("Invalid persisted budget retention cursor"), { code: "RADAR_BUDGET_RETENTION_CURSOR_INVALID" });
    }
    return row.value.afterTaskId;
  }
  async function retireRadarModelBudgets(options = {}) {
    const params = normalize(options);
    if (!valid(params)) return invalid();
    return withRetentionTransaction(tx => processBatch(tx, params));
  }
  async function readRadarModelBudgetRetentionPreview(options = {}) {
    const params = normalize(options);
    if (!valid(params)) return invalid();
    return withClient(async tx => {
      const cursor = await tx.query("SELECT value FROM wiki_app_state WHERE key=$1", [CURSOR_KEY]);
      const result = await processBatch(tx, { ...params, afterTaskId: cursorFrom(cursor.rows[0]) }, true);
      return Result.ok({ ...result, lastBatch: cursor.rows[0]?.value?.lastBatch || null });
    });
  }
  async function runRadarModelBudgetRetention(options = {}) {
    const params = normalize(options);
    if (!valid(params)) return invalid();
    return withRetentionTransaction(async tx => {
      await tx.query(`INSERT INTO wiki_app_state (key, value) VALUES ($1, '{"version":1,"afterTaskId":""}'::jsonb)
        ON CONFLICT (key) DO NOTHING`, [CURSOR_KEY]);
      const cursor = await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [CURSOR_KEY]);
      const result = await processBatch(tx, { ...params, afterTaskId: cursorFrom(cursor.rows[0]) });
      const saved = await tx.query(`UPDATE wiki_app_state SET value=$2::jsonb, updated_at=clock_timestamp()
        WHERE key=$1 RETURNING key`, [CURSOR_KEY, JSON.stringify({ version: 1, afterTaskId: result.nextTaskId, lastBatch: result })]);
      if (saved.rows.length !== 1) throw new Error("Budget retention cursor write was not confirmed");
      return result;
    });
  }
  function withRetentionTransaction(action) {
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SET LOCAL lock_timeout = '5s'");
      await tx.query("SET LOCAL statement_timeout = '30s'");
      return action(tx);
    }));
  }
  async function processBatch(tx, { minimumAgeMs, limit, afterTaskId }, dryRun = false) {
      const rows = await tx.query(`SELECT ledger.task_id, ledger.data, ledger.revision,
        pg_column_size(ledger.data)::bigint AS stored_bytes,
        floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms
        FROM wiki_pipeline_stage_checkpoints ledger
        WHERE ledger.namespace=$1 AND ledger.data->>'version'='1'
          AND ledger.updated_at < clock_timestamp() - ($2::bigint * interval '1 millisecond')
          AND ledger.task_id > $3
          AND ledger.owner_type IN ('radar_candidate', 'radar_scan')
          AND NOT EXISTS (SELECT 1 FROM wiki_financing_radar_candidates candidate WHERE candidate.candidate_key=ledger.owner_id)
          AND NOT EXISTS (SELECT 1 FROM wiki_jobs job WHERE job.id=ledger.owner_id)
          AND NOT EXISTS (SELECT 1 FROM wiki_pipeline_stage_checkpoints recovery
            WHERE recovery.namespace=$4 AND recovery.owner_id=ledger.owner_id AND recovery.status <> 'completed')
        ORDER BY ledger.task_id LIMIT $5 ${dryRun ? "" : "FOR UPDATE OF ledger SKIP LOCKED"}`,
      [RADAR_MODEL_BUDGET_NAMESPACE, minimumAgeMs, afterTaskId, RADAR_JOB_RECOVERY_NAMESPACE, limit]);
      const result = { dryRun, afterTaskId, scanned: rows.rows.length, eligible: 0, retired: 0, retained: 0,
        scannedBytes: 0, eligibleBytes: 0, retiredBytesBefore: 0, retiredBytesAfter: 0,
        invalid: [], nextTaskId: rows.rows.at(-1)?.task_id || "" };
      for (const row of rows.rows) {
        result.scannedBytes += Number(row.stored_bytes || 0);
        const retired = retireModelBudgetCheckpoint(row.data, {
          nowMs: Number(row.now_ms), fingerprint: stableHash(row.data), allowIncomplete: true
        });
        if (!retired.ok) { result.invalid.push({ taskId: row.task_id, code: retired.code }); continue; }
        if (!retired.retired) { result.retained += 1; continue; }
        result.eligible += 1;
        result.eligibleBytes += Number(row.stored_bytes || 0);
        if (dryRun) continue;
        const saved = await tx.query(`UPDATE wiki_pipeline_stage_checkpoints
          SET data=$2::jsonb, status='completed', expires_at=NULL, revision=revision+1, updated_at=clock_timestamp()
          WHERE task_id=$1 AND revision=$3 RETURNING task_id, pg_column_size(data)::bigint AS stored_bytes`, [row.task_id, JSON.stringify(retired.checkpoint), row.revision]);
        if (saved.rows.length !== 1) throw new Error("Budget retirement write was not confirmed");
        result.retired += 1;
        result.retiredBytesBefore += Number(row.stored_bytes || 0);
        result.retiredBytesAfter += Number(saved.rows[0].stored_bytes || 0);
      }
      return Result.ok(result);
  }
  return { retireRadarModelBudgets, readRadarModelBudgetRetentionPreview, runRadarModelBudgetRetention };
}

module.exports = { createPostgresRadarBudgetRetentionStore };
