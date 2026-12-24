"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { evaluateTaskArtifactRetention } = require("../../../ai/task-artifact-retention-policy.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");

const CURSOR_KEY = "radarExecutionReceiptRetention:v1";

function createPostgresRadarExecutionReceiptRetentionStore({ withClient }) {
  async function run(options = {}, dryRun) {
    let {
      afterJobId = "",
      afterLeaseId = "",
      minimumAgeMs = 30 * 86400000,
      limit = 10
    } = options;
    if (typeof afterJobId !== "string" || afterJobId.length > 1024
      || typeof afterLeaseId !== "string" || afterLeaseId.length > 1024
      || !Number.isSafeInteger(minimumAgeMs) || minimumAgeMs < 86400000
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return Result.fail("Invalid execution receipt retention bounds", {
        code: "RADAR_EXECUTION_RECEIPT_RETENTION_INVALID"
      });
    }
    return withClient(client => withTransaction(client, async tx => {
      if (dryRun) await tx.query("SET TRANSACTION READ ONLY");
      await tx.query("SET LOCAL lock_timeout = '2s'");
      await tx.query("SET LOCAL statement_timeout = '10s'");
      const managedCursor = options.afterJobId === undefined && options.afterLeaseId === undefined;
      if (managedCursor) {
        if (!dryRun) await tx.query(`INSERT INTO wiki_app_state(key,value)
          VALUES($1,'{"version":1,"afterJobId":"","afterLeaseId":""}'::jsonb)
          ON CONFLICT(key) DO NOTHING`, [CURSOR_KEY]);
        const cursor = await tx.query(`SELECT value FROM wiki_app_state WHERE key=$1 ${dryRun ? "" : "FOR UPDATE"}`, [CURSOR_KEY]);
        const saved = cursor.rows[0]?.value;
        if (saved && (saved.version !== 1 || typeof saved.afterJobId !== "string"
          || saved.afterJobId.length > 1024 || typeof saved.afterLeaseId !== "string"
          || saved.afterLeaseId.length > 1024)) {
          throw new Error("Invalid execution receipt retention cursor");
        }
        if (!dryRun && !saved) throw new Error("Execution receipt retention cursor unavailable");
        afterJobId = saved?.afterJobId || "";
        afterLeaseId = saved?.afterLeaseId || "";
      }
      const rows = await tx.query(`SELECT receipt.job_id,receipt.lease_id,receipt.job_type,
        receipt.task_id,receipt.candidate_key,ledger.task_id AS ledger_id,
        ledger.owner_type AS ledger_owner_type,ledger.owner_id AS ledger_owner_id,
        ledger.data AS ledger_data,
        floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms
        FROM wiki_job_execution_receipts receipt
        JOIN wiki_pipeline_stage_checkpoints ledger
          ON ledger.task_id=$1 || ':' || receipt.task_id
        WHERE receipt.task_id<>'' AND ledger.namespace=$1
          AND (
            (ledger.owner_type='radar_candidate' AND receipt.candidate_key<>''
              AND ledger.owner_id=receipt.candidate_key)
            OR (ledger.owner_type='radar_scan' AND receipt.job_type='financing-radar-scan'
              AND receipt.candidate_key='' AND ledger.owner_id=receipt.job_id)
          )
          AND ledger.data->>'kind'='retired-model-budget'
          AND receipt.terminal_at < clock_timestamp()-($4::bigint * interval '1 millisecond')
          AND ledger.updated_at < clock_timestamp()-($4::bigint * interval '1 millisecond')
          AND (receipt.job_id,receipt.lease_id)>($2::text,$3::text)
          AND NOT EXISTS (SELECT 1 FROM wiki_late_task_artifacts late
            WHERE late.job_id=receipt.job_id AND late.lease_id=receipt.lease_id)
        ORDER BY receipt.job_id,receipt.lease_id LIMIT $5
        ${dryRun ? "" : "FOR UPDATE OF receipt SKIP LOCKED"}`,
      [RADAR_MODEL_BUDGET_NAMESPACE, afterJobId, afterLeaseId, minimumAgeMs, limit]);
      const result = {
        dryRun,
        scanned: rows.rows.length,
        eligible: 0,
        deleted: 0,
        retained: [],
        invalid: [],
        nextJobId: rows.rows.at(-1)?.job_id || "",
        nextLeaseId: rows.rows.at(-1)?.lease_id || ""
      };
      for (const row of rows.rows) {
        let ledger = row.ledger_data;
        let nowMs = Number(row.now_ms);
        if (!dryRun) {
          // Late writers lock the receipt before the budget ledger. Keep the same order.
          const locked = await tx.query(`SELECT owner_type,owner_id,data,
            floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms
            FROM wiki_pipeline_stage_checkpoints
            WHERE task_id=$1 AND namespace=$2
            FOR UPDATE`, [row.ledger_id, RADAR_MODEL_BUDGET_NAMESPACE]);
          if (!locked.rows.length) {
            result.retained.push(identity(row, "budget-owner-unavailable"));
            continue;
          }
          if (!budgetOwnerMatchesReceipt(row, locked.rows[0])) {
            result.retained.push(identity(row, "budget-owner-mismatch"));
            continue;
          }
          ledger = locked.rows[0].data;
          nowMs = Number(locked.rows[0].now_ms);
        }
        const eligibility = evaluateTaskArtifactRetention(ledger, {
          taskId: row.task_id,
          nowMs,
          minimumAgeMs
        });
        if (!eligibility.ok) {
          result.invalid.push(identity(row, eligibility.code));
          continue;
        }
        if (!eligibility.eligible) {
          result.retained.push(identity(row, eligibility.reason));
          continue;
        }
        result.eligible += 1;
        if (dryRun) continue;
        const late = await tx.query(`SELECT 1 FROM wiki_late_task_artifacts
          WHERE job_id=$1 AND lease_id=$2 LIMIT 1`, [row.job_id, row.lease_id]);
        if (late.rows.length) {
          result.eligible -= 1;
          result.retained.push(identity(row, "late-artifact-reference"));
          continue;
        }
        const deleted = await tx.query(`DELETE FROM wiki_job_execution_receipts
          WHERE job_id=$1 AND lease_id=$2 RETURNING job_id`, [row.job_id, row.lease_id]);
        if (deleted.rows.length !== 1) throw new Error("Execution receipt retirement was not confirmed");
        result.deleted += 1;
      }
      if (!rows.rows.length) {
        result.nextJobId = "";
        result.nextLeaseId = "";
      }
      if (managedCursor && !dryRun) {
        const saved = await tx.query(`UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp()
          WHERE key=$1 RETURNING key`, [CURSOR_KEY, JSON.stringify({
          version: 1,
          afterJobId: result.nextJobId,
          afterLeaseId: result.nextLeaseId,
          lastBatch: result
        })]);
        if (saved.rows.length !== 1) throw new Error("Execution receipt retention cursor write was not confirmed");
      }
      return Result.ok(result);
    }));
  }

  return {
    readRadarExecutionReceiptRetentionPreview: options => run(options, true),
    cleanupRadarExecutionReceipts: options => run(options, false)
  };
}

function identity(row, reason) {
  return { jobId: row.job_id, leaseId: row.lease_id, reason };
}

function budgetOwnerMatchesReceipt(receipt, ledger) {
  return (ledger.owner_type === "radar_candidate" && receipt.candidate_key !== ""
    && ledger.owner_id === receipt.candidate_key)
    || (ledger.owner_type === "radar_scan" && receipt.job_type === "financing-radar-scan"
      && receipt.candidate_key === "" && ledger.owner_id === receipt.job_id);
}

module.exports = { createPostgresRadarExecutionReceiptRetentionStore };
