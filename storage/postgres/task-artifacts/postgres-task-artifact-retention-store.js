"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { RADAR_MODEL_BUDGET_NAMESPACE: NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { evaluateTaskArtifactRetention } = require("../../../ai/task-artifact-retention-policy.js");
const CURSOR_KEY = "taskArtifactRetention:v1";
const MAX_BYTES = 64 * 1024 * 1024;

function createPostgresTaskArtifactRetentionStore({ withClient }) {
  async function run(options = {}, dryRun) {
    let { afterTaskId = "", limit = 10, minimumAgeMs = 30 * 86400000, maxBytes = MAX_BYTES } = options;
    if (typeof afterTaskId !== "string" || afterTaskId.length > 1024
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || !Number.isSafeInteger(minimumAgeMs) || minimumAgeMs < 86400000
      || !Number.isSafeInteger(maxBytes) || maxBytes < MAX_BYTES || maxBytes > 16 * MAX_BYTES) {
      return Result.fail("Invalid artifact retention bounds", { code: "TASK_ARTIFACT_RETENTION_INVALID" });
    }
    return withClient(client => withTransaction(client, async tx => {
      if (dryRun) await tx.query("SET TRANSACTION READ ONLY");
      await tx.query("SET LOCAL lock_timeout = '2s'");
      await tx.query("SET LOCAL statement_timeout = '10s'");
      const managedCursor = options.afterTaskId === undefined;
      if (managedCursor) {
        if (!dryRun) await tx.query(`INSERT INTO wiki_app_state(key,value) VALUES($1,'{"version":1,"afterTaskId":""}'::jsonb)
          ON CONFLICT(key) DO NOTHING`, [CURSOR_KEY]);
        const cursor = await tx.query(`SELECT value FROM wiki_app_state WHERE key=$1 ${dryRun ? "" : "FOR UPDATE"}`, [CURSOR_KEY]);
        const saved = cursor.rows[0]?.value;
        if (saved && (saved.version !== 1 || typeof saved.afterTaskId !== "string" || saved.afterTaskId.length > 1024)) {
          throw new Error("Invalid artifact retention cursor");
        }
        if (!dryRun && !saved) throw new Error("Artifact retention cursor unavailable");
        afterTaskId = saved?.afterTaskId || "";
      }
      const started = await tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms");
      const deadline = Number(started.rows[0].now_ms) + 10000;
      const rows = await tx.query(`SELECT ledger.task_id AS ledger_id, ledger.owner_id, ledger.owner_type,
        ledger.data, owner.task_id FROM wiki_task_artifact_owners owner
        JOIN wiki_pipeline_stage_checkpoints ledger ON ledger.task_id=$1 || ':' || owner.task_id
        WHERE ledger.namespace=$1 AND ledger.status='completed'
          AND ledger.owner_type IN ('radar_candidate','radar_scan')
          AND ledger.data->>'kind'='retired-model-budget' AND owner.task_id > $2
          AND ledger.updated_at < clock_timestamp()-($3::bigint * interval '1 millisecond')
          AND owner.created_at < clock_timestamp()-($3::bigint * interval '1 millisecond')
          AND EXISTS (SELECT 1 FROM wiki_task_artifacts payload WHERE payload.task_id=owner.task_id)
        ORDER BY owner.task_id LIMIT $4 ${dryRun ? "" : "FOR UPDATE OF ledger SKIP LOCKED"}`,
      [NAMESPACE, afterTaskId, minimumAgeMs, limit]);
      const result = { dryRun, scanned: rows.rows.length, eligible: 0, deletedArtifacts: 0,
        deletedBytes: 0, eligibleBytes: 0, eligibleLateArtifacts: 0, retiredLateArtifacts: 0,
        retained: [], invalid: [], nextTaskId: "", byteLimitReached: false, timeLimitReached: false };
      for (const row of rows.rows) {
        result.nextTaskId = row.task_id;
        // All writers lock the original ledger first. Never reverse ledger/owner lock order.
        if (!dryRun) {
          const owner = await tx.query("SELECT task_id FROM wiki_task_artifact_owners WHERE task_id=$1 FOR UPDATE SKIP LOCKED", [row.task_id]);
          if (!owner.rows.length) { result.retained.push({ taskId: row.task_id, reason: "owner-locked" }); continue; }
        }
        const time = await tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms");
        if (Number(time.rows[0].now_ms) >= deadline) { result.timeLimitReached = true; break; }
        if (typeof row.owner_id !== "string" || !row.owner_id) {
          result.invalid.push({ taskId: row.task_id, code: "TASK_ARTIFACT_RETENTION_OWNER_REQUIRED" }); continue;
        }
        const eligibility = evaluateTaskArtifactRetention(row.data, { taskId: row.task_id, nowMs: Number(time.rows[0].now_ms), minimumAgeMs });
        if (!eligibility.ok) { result.invalid.push({ taskId: row.task_id, code: eligibility.code }); continue; }
        if (!eligibility.eligible) { result.retained.push({ taskId: row.task_id, reason: eligibility.reason }); continue; }
        const references = await inspectReferences(tx, row, minimumAgeMs);
        if (references.referenced) { result.retained.push({ taskId: row.task_id, reason: "retained-reference" }); continue; }
        if (references.activeLateArtifacts !== references.retireableLateArtifacts) {
          result.retained.push({ taskId: row.task_id, reason: "late-artifact-retention-window" }); continue;
        }
        const payloads = await tx.query(`SELECT digest,byte_size FROM wiki_task_artifacts
          WHERE task_id=$1 ORDER BY digest LIMIT 4096`, [row.task_id]);
        const digests = [];
        let bytes = 0;
        for (const payload of payloads.rows) {
          const size = Number(payload.byte_size);
          if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) throw new Error("Invalid retained artifact byte size");
          if (result.eligibleBytes + bytes + size > maxBytes) { result.byteLimitReached = true; break; }
          bytes += size;
          digests.push(payload.digest);
        }
        result.eligible += 1;
        result.eligibleBytes += bytes;
        result.eligibleLateArtifacts += references.retireableLateArtifacts;
        if (!dryRun && digests.length) {
          if (references.retireableLateArtifacts) {
            const retiredLate = await tx.query(`UPDATE wiki_late_task_artifacts SET retired_at=clock_timestamp()
              WHERE task_id=$1 AND retired_at IS NULL
                AND created_at < clock_timestamp()-($2::bigint * interval '1 millisecond')
              RETURNING request_key`, [row.task_id, minimumAgeMs]);
            if (retiredLate.rows.length !== references.retireableLateArtifacts) {
              throw new Error("Late artifact retirement was not confirmed");
            }
            result.retiredLateArtifacts += retiredLate.rows.length;
          }
          const saved = await tx.query(`UPDATE wiki_task_artifact_owners SET retired_at=COALESCE(retired_at,clock_timestamp())
            WHERE task_id=$1 RETURNING task_id`, [row.task_id]);
          if (saved.rows.length !== 1) throw new Error("Artifact retirement was not confirmed");
          const deleted = await tx.query(`DELETE FROM wiki_task_artifacts WHERE task_id=$1 AND digest=ANY($2::text[])
            RETURNING byte_size`, [row.task_id, digests]);
          if (deleted.rows.length !== digests.length || deleted.rows.reduce((sum, item) => sum + Number(item.byte_size), 0) !== bytes) {
            throw new Error("Artifact cleanup was not confirmed");
          }
          result.deletedArtifacts += deleted.rows.length;
          result.deletedBytes += bytes;
        }
        if (result.byteLimitReached) break;
      }
      // Cursor wraps; skipped locks and partially cleaned owners are revisited on the next sweep.
      if (!rows.rows.length) result.nextTaskId = "";
      if (managedCursor && !dryRun) {
        const saved = await tx.query("UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp() WHERE key=$1 RETURNING key",
          [CURSOR_KEY, JSON.stringify({ version: 1, afterTaskId: result.nextTaskId, lastBatch: result })]);
        if (saved.rows.length !== 1) throw new Error("Artifact retention cursor write was not confirmed");
      }
      return Result.ok(result);
    }));
  }
  return { readTaskArtifactRetentionPreview: options => run(options, true),
    cleanupTaskArtifacts: options => run(options, false) };
}

async function inspectReferences(tx, row, minimumAgeMs) {
  // Check complete retained snapshots, including terminal jobs, not merely running work.
  // Params stay in JSONB variables; task IDs never become JSONPath or SQL source.
  const refs = await tx.query(`SELECT
    EXISTS(SELECT 1 FROM wiki_financing_radar_candidates candidate WHERE candidate_key=$2
      OR jsonb_path_exists(to_jsonb(candidate),'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_jobs job WHERE id=$2
      OR jsonb_path_exists(to_jsonb(job),'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_pipeline_stage_checkpoints WHERE task_id<>$3 AND
      (owner_id IN ($1,$2) OR jsonb_path_exists(data,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text))))
    OR EXISTS(SELECT 1 FROM wiki_drafts WHERE jsonb_path_exists(data,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_sources_core WHERE jsonb_path_exists(data,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_entries WHERE jsonb_path_exists(data,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_entry_versions WHERE jsonb_path_exists(snapshot,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text))
      OR jsonb_path_exists(diff,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    OR EXISTS(SELECT 1 FROM wiki_app_state WHERE key<>$4 AND jsonb_path_exists(value,'$.** ? (@ == $task || @ == $owner)',jsonb_build_object('task',$1::text,'owner',$2::text)))
    AS referenced`, [row.task_id, row.owner_id, row.ledger_id, CURSOR_KEY]);
  if (typeof refs.rows[0]?.referenced !== "boolean") throw new Error("Artifact reference inspection was not confirmed");
  const late = await tx.query(`SELECT
    count(*) FILTER (WHERE retired_at IS NULL)::int AS active_late_artifacts,
    count(*) FILTER (WHERE retired_at IS NULL
      AND created_at < clock_timestamp()-($2::bigint * interval '1 millisecond'))::int AS retireable_late_artifacts
    FROM wiki_late_task_artifacts WHERE task_id=$1`, [row.task_id, minimumAgeMs]);
  const activeLateArtifacts = Number(late.rows[0]?.active_late_artifacts);
  const retireableLateArtifacts = Number(late.rows[0]?.retireable_late_artifacts);
  if (!Number.isSafeInteger(activeLateArtifacts) || activeLateArtifacts < 0
    || !Number.isSafeInteger(retireableLateArtifacts) || retireableLateArtifacts < 0
    || retireableLateArtifacts > activeLateArtifacts) throw new Error("Late artifact reference inspection was not confirmed");
  return { referenced: refs.rows[0].referenced, activeLateArtifacts, retireableLateArtifacts };
}
module.exports = { createPostgresTaskArtifactRetentionStore };
