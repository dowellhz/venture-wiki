"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { MANUAL_EVIDENCE_SOURCE_RETRY_NAMESPACE: NS } = require("../../../shared/pipeline-checkpoint-contract.js");
const { validateManualEvidenceSourceIntent } = require("../../../radar-company/manual-evidence-source-intent.js");
const { reserveSourceRecoveryAttempt, finishSourceRecoveryAttempt,
  grantSourceRecoveryAttempt } = require("../../../radar-company/manual-evidence-source-retry-policy.js");
const { retireSourceRecoveryRetryState } = require("../../../radar-company/manual-evidence-source-retry-retention-policy.js");
const RETENTION_CURSOR_KEY = "manualEvidenceSourceRetryRetention:v1";
function createPostgresManualEvidenceSourceRetryStore({ withClient }) {
  async function claimManualEvidenceSourceRecovery(intent, leaseId, acknowledge = false) {
    const checked = validateManualEvidenceSourceIntent(intent);
    if (!checked.ok) return checked;
    if (typeof leaseId !== "string" || !leaseId || leaseId.length > 256) return Result.fail("来源恢复租约无效");
    const baseId = `${NS}:${intent.id}`;
    const id = acknowledge ? `${baseId}:ack` : baseId;
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [id]);
      if (acknowledge) {
        const original = (await tx.query("SELECT namespace,owner_id,data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [baseId])).rows[0];
        if (original?.namespace !== NS || original.owner_id !== intent.identity.candidateKey
          || original.data?.intentId !== intent.id || original.data?.status !== "completed") {
          return Result.fail("来源回填尚未确认，不能确认本地记录", { code: "RADAR_SOURCE_ACK_NOT_READY" });
        }
      }
      const row = (await tx.query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE", [id])).rows[0];
      if (row && (row.namespace !== NS || row.owner_id !== intent.identity.candidateKey || row.data?.intentId !== intent.id)) {
        return Result.fail("来源恢复身份冲突", { code: "RADAR_SOURCE_RETRY_INVALID" });
      }
      const nowMs = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).getTime();
      const reserved = reserveSourceRecoveryAttempt(row?.data, nowMs, row?.lease_expires_at ? new Date(row.lease_expires_at).getTime() : 0);
      if (!reserved.ok || !reserved.claimed) return reserved;
      const state = { ...reserved.state, intentId: intent.id, phase: acknowledge ? "acknowledge" : "reconcile" };
      await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision,lease_id,lease_expires_at)
        VALUES($1,$2,'radar_candidate',$3,'running',$4,1,$5,clock_timestamp()+interval '5 minutes')
        ON CONFLICT(task_id) DO UPDATE SET data=EXCLUDED.data,status='running',revision=wiki_pipeline_stage_checkpoints.revision+1,
          lease_id=EXCLUDED.lease_id,lease_expires_at=EXCLUDED.lease_expires_at,updated_at=clock_timestamp()`,
      [id, NS, intent.identity.candidateKey, JSON.stringify(state), leaseId]);
      return Result.ok({ claimed: true, claim: { id, leaseId, attempt: state.attempts } });
    }));
  }
  async function finishManualEvidenceSourceRecovery(claim, outcome) {
    if (!claim || typeof claim.id !== "string" || !claim.id.startsWith(`${NS}:`) || typeof claim.leaseId !== "string") return Result.fail("来源恢复确认身份无效");
    return withClient(client => withTransaction(client, async tx => {
      const row = (await tx.query(`SELECT *,lease_expires_at>clock_timestamp() AS owned FROM wiki_pipeline_stage_checkpoints
        WHERE task_id=$1 AND namespace=$2 AND lease_id=$3 FOR UPDATE`, [claim.id, NS, claim.leaseId])).rows[0];
      if (!row?.owned || row.data?.attempts !== claim.attempt) return Result.fail("来源恢复确认失去所有权", { code: "RADAR_SOURCE_RETRY_CONFLICT" });
      const nowMs = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).getTime();
      const finished = finishSourceRecoveryAttempt(row.data, nowMs, outcome);
      if (!finished.ok) return finished;
      await tx.query(`UPDATE wiki_pipeline_stage_checkpoints SET data=$2::jsonb,status=$3,lease_id='',lease_expires_at=NULL,
        revision=revision+1,updated_at=clock_timestamp() WHERE task_id=$1`, [claim.id, JSON.stringify(finished.state), finished.state.status]);
      return Result.ok({ state: finished.state });
    }));
  }
  async function readManualEvidenceSourceRecoveryRetry(input = {}) {
    const identity = retryIdentity(input);
    if (!identity.ok) return identity;
    return withClient(async client => {
      const row = (await client.query(`SELECT owner_id,data,revision,status,lease_expires_at
        FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 AND namespace=$2`, [identity.taskId, NS])).rows[0];
      if (!row) return Result.fail("来源恢复重试记录不存在", { code: "RADAR_SOURCE_RETRY_NOT_FOUND" });
      return Result.ok({ intentId: identity.intentId, phase: identity.phase, candidateKey: row.owner_id,
        revision: Number(row.revision), status: row.data?.status || row.status, attempts: row.data?.attempts ?? null,
        manualGrants: row.data?.manualGrants ?? 0, nextAttemptAt: row.data?.nextAttemptAt ?? null,
        lastError: row.data?.lastError || "", leaseExpiresAt: row.lease_expires_at || null });
    });
  }
  async function grantManualEvidenceSourceRecoveryRetry(input = {}) {
    const identity = retryIdentity(input);
    if (!identity.ok) return identity;
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      return Result.fail("来源恢复重试版本无效", { code: "RADAR_SOURCE_RETRY_GRANT_INVALID" });
    }
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [identity.taskId]);
      const row = (await tx.query(`SELECT owner_id,data,revision FROM wiki_pipeline_stage_checkpoints
        WHERE task_id=$1 AND namespace=$2 FOR UPDATE`, [identity.taskId, NS])).rows[0];
      if (!row) return Result.fail("来源恢复重试记录不存在", { code: "RADAR_SOURCE_RETRY_NOT_FOUND" });
      if (Number(row.revision) !== input.expectedRevision) {
        return Result.fail("来源恢复重试记录已变化，请刷新后重试", { code: "RADAR_SOURCE_RETRY_GRANT_CONFLICT" });
      }
      const nowMs = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).getTime();
      const granted = grantSourceRecoveryAttempt(row.data, nowMs, input);
      if (!granted.ok) return granted;
      const updated = await tx.query(`UPDATE wiki_pipeline_stage_checkpoints SET data=$2::jsonb,status='waiting',
        lease_id='',lease_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp()
        WHERE task_id=$1 AND revision=$3 RETURNING revision`,
      [identity.taskId, JSON.stringify(granted.state), input.expectedRevision]);
      if (updated.rows.length !== 1) return Result.fail("来源恢复重试记录已变化，请刷新后重试", { code: "RADAR_SOURCE_RETRY_GRANT_CONFLICT" });
      return Result.ok({ intentId: identity.intentId, phase: identity.phase, candidateKey: row.owner_id,
        revision: Number(updated.rows[0].revision), attempts: granted.state.attempts,
        manualGrants: granted.state.manualGrants, status: granted.state.status });
    }));
  }
  function normalizeRetention(options = {}) {
    return { minimumAgeMs: options.minimumAgeMs ?? 30 * 86400000,
      limit: options.limit ?? 100, afterTaskId: options.afterTaskId ?? "" };
  }
  function validateRetention(options) {
    return Number.isSafeInteger(options.minimumAgeMs) && options.minimumAgeMs >= 86400000
      && Number.isSafeInteger(options.limit) && options.limit >= 1 && options.limit <= 1000
      && typeof options.afterTaskId === "string";
  }
  function readRetentionCursor(row) {
    if (!row) return "";
    if (row.value?.version !== 1 || typeof row.value.afterTaskId !== "string") {
      throw Object.assign(new Error("来源恢复账本清理游标无效"), { code: "RADAR_SOURCE_RETRY_RETENTION_CURSOR_INVALID" });
    }
    return row.value.afterTaskId;
  }
  async function readManualEvidenceSourceRetryRetentionPreview(options = {}) {
    const normalized = normalizeRetention(options);
    if (!validateRetention(normalized)) return Result.fail("来源恢复账本清理范围无效", { code: "RADAR_SOURCE_RETRY_RETENTION_INVALID" });
    return withClient(async client => {
      const cursor = await client.query("SELECT value FROM wiki_app_state WHERE key=$1", [RETENTION_CURSOR_KEY]);
      return processRetentionBatch(client, { ...normalized, afterTaskId: readRetentionCursor(cursor.rows[0]) }, true);
    });
  }
  async function runManualEvidenceSourceRetryRetention(options = {}) {
    const normalized = normalizeRetention(options);
    if (!validateRetention(normalized)) return Result.fail("来源恢复账本清理范围无效", { code: "RADAR_SOURCE_RETRY_RETENTION_INVALID" });
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SET LOCAL lock_timeout = '5s'");
      await tx.query("SET LOCAL statement_timeout = '30s'");
      await tx.query(`INSERT INTO wiki_app_state(key,value) VALUES($1,'{"version":1,"afterTaskId":""}'::jsonb)
        ON CONFLICT(key) DO NOTHING`, [RETENTION_CURSOR_KEY]);
      const cursor = await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [RETENTION_CURSOR_KEY]);
      const result = await processRetentionBatch(tx, { ...normalized, afterTaskId: readRetentionCursor(cursor.rows[0]) });
      if (!result.ok) return result;
      const saved = await tx.query(`UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp()
        WHERE key=$1 RETURNING key`, [RETENTION_CURSOR_KEY, JSON.stringify({ version: 1,
        afterTaskId: result.nextTaskId, lastBatch: result })]);
      if (saved.rows.length !== 1) throw new Error("来源恢复账本清理游标写入未确认");
      return result;
    }));
  }
  async function processRetentionBatch(client, options, dryRun = false) {
    const rows = await client.query(`SELECT task_id,data,revision,pg_column_size(data)::bigint AS stored_bytes,
      floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms
      FROM wiki_pipeline_stage_checkpoints WHERE namespace=$1 AND status='completed'
        AND data->>'version'='1' AND data->>'status'='completed'
        AND COALESCE(data->>'retired','false')<>'true'
        AND updated_at < clock_timestamp()-($2::bigint*interval '1 millisecond') AND task_id>$3
      ORDER BY task_id LIMIT $4 ${dryRun ? "" : "FOR UPDATE SKIP LOCKED"}`, [NS, options.minimumAgeMs, options.afterTaskId, options.limit]);
    const summary = { dryRun, afterTaskId: options.afterTaskId, scanned: rows.rows.length, eligible: 0,
      retired: 0, retained: 0, scannedBytes: 0, retiredBytesBefore: 0, retiredBytesAfter: 0,
      invalid: [], nextTaskId: rows.rows.at(-1)?.task_id || "" };
    for (const row of rows.rows) {
      summary.scannedBytes += Number(row.stored_bytes || 0);
      const retired = retireSourceRecoveryRetryState(row.data, Number(row.now_ms));
      if (!retired.ok) { summary.invalid.push({ taskId: row.task_id, code: retired.code }); continue; }
      if (!retired.retired) { summary.retained++; continue; }
      summary.eligible++;
      if (dryRun) continue;
      const saved = await client.query(`UPDATE wiki_pipeline_stage_checkpoints SET data=$2::jsonb,
        revision=revision+1,updated_at=clock_timestamp() WHERE task_id=$1 AND revision=$3
        RETURNING pg_column_size(data)::bigint AS stored_bytes`, [row.task_id, JSON.stringify(retired.state), row.revision]);
      if (saved.rows.length !== 1) throw new Error("来源恢复账本压缩写入未确认");
      summary.retired++;
      summary.retiredBytesBefore += Number(row.stored_bytes || 0);
      summary.retiredBytesAfter += Number(saved.rows[0].stored_bytes || 0);
    }
    return Result.ok(summary);
  }
  return { claimManualEvidenceSourceRecovery, finishManualEvidenceSourceRecovery,
    claimManualEvidenceSourceAcknowledgement: (intent, leaseId) => claimManualEvidenceSourceRecovery(intent, leaseId, true),
    readManualEvidenceSourceRecoveryRetry, grantManualEvidenceSourceRecoveryRetry,
    readManualEvidenceSourceRetryRetentionPreview, runManualEvidenceSourceRetryRetention };
}
function retryIdentity(input = {}) {
  const intentId = typeof input.intentId === "string" ? input.intentId.trim() : "";
  const phase = input.phase === "acknowledge" ? "acknowledge" : input.phase === "reconcile" ? "reconcile" : "";
  if (!/^[a-f0-9]{64}$/.test(intentId) || !phase) {
    return Result.fail("来源恢复重试身份无效", { code: "RADAR_SOURCE_RETRY_GRANT_INVALID" });
  }
  const baseId = `${NS}:${intentId}`;
  return Result.ok({ intentId, phase, taskId: phase === "acknowledge" ? `${baseId}:ack` : baseId });
}
module.exports = { createPostgresManualEvidenceSourceRetryStore };
