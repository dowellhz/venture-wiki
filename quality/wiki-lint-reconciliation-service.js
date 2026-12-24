"use strict";
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
function createLintReconciliationService({ store, lease, namespace, key, cursorField, targetField,
  readTargets, enqueueTarget, isEnabled = async () => true, auditEvent, errorCode,
  appendAuditEvent = async () => {}, intervalMs = 60000, batchSize = 20, maxBatchDurationMs = 10000, now = Date.now, reportError = () => {} }) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000 || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100
    || !Number.isSafeInteger(maxBatchDurationMs) || maxBatchDurationMs < 1) {
    throw new TypeError("Lint reconciliation interval or batch size is invalid");
  }
  const audit = createAuditRecorder(appendAuditEvent);
  let inFlight = null;
  let nextLocalRunAt = 0;
  async function reconcile() {
    if (store.isEnabled?.() === false) return Result.ok({ skipped: true, reason: "postgres_required" });
    if (!await isEnabled()) {
      nextLocalRunAt = now() + intervalMs;
      return Result.ok({ skipped: true, reason: "disabled" });
    }
    const release = await lease.acquire(key);
    if (!release) return Result.ok({ skipped: true, reason: "leased_elsewhere" });
    const { taskId, leaseId } = release.lease;
    try {
      release.signal.throwIfAborted();
      const saved = await store.readPipelineCheckpoint(taskId);
      const initial = saved?.namespace === namespace && saved?.key === key && saved.version === undefined;
      let cursor = initial ? { version: 1, [cursorField]: "", nextRunAt: 0 } : saved;
      if (cursor?.version !== 1 || typeof cursor[cursorField] !== "string" || !Number.isFinite(cursor.nextRunAt)) {
        throw new Error("质量任务扫描游标缺失或无效，不能假定已完成扫描");
      }
      nextLocalRunAt = cursor.nextRunAt;
      if (now() < cursor.nextRunAt) return Result.ok({ skipped: true, reason: "not_due" });
      const batchDeadline = now() + maxBatchDurationMs;
      const targets = await readTargets({ afterId: cursor[cursorField], limit: batchSize });
      if (!Array.isArray(targets) || targets.length > batchSize) throw new Error("质量任务扫描页无效");
      const stats = { scanned: 0, queued: 0, duplicate: 0, completed: 0, blocked: 0, failed: 0, timeLimited: false, outcomes: [] };
      async function checkpoint(afterId) {
        release.signal.throwIfAborted();
        cursor = { version: 1, [cursorField]: afterId, nextRunAt: now() + intervalMs, lastBatch: { ...stats, outcomes: [...stats.outcomes] } };
        const result = await store.writePipelineCheckpoint(taskId, cursor, {
          namespace, ownerType: "coordination", ownerId: key, leaseId, status: "waiting", leaseDurationMs: 90000
        });
        if (!result?.ok) throw new Error(result?.error || "质量任务扫描游标保存未确认");
      }
      for (const targetId of targets) {
        release.signal.throwIfAborted();
        if (now() >= batchDeadline) { stats.timeLimited = true; await checkpoint(cursor[cursorField]); break; }
        if (typeof targetId !== "string" || !targetId || Buffer.compare(Buffer.from(targetId), Buffer.from(cursor[cursorField])) <= 0) throw new Error("质量任务扫描页顺序无效");
        const result = await enqueueTarget(targetId, { coordinationLease: { taskId, leaseId }, signal: release.signal });
        stats.scanned++;
        if (!result?.ok) stats.failed++;
        else if (result.queued) stats.queued++;
        else if (result.duplicate) stats.duplicate++;
        else if (result.reason === "completed") stats.completed++;
        else stats.blocked++;
        stats.outcomes.push({ [targetField]: targetId, jobId: result?.job?.id || "", code: result?.code || result?.reason || (result?.queued ? "queued" : "unknown"),
          error: result?.ok ? "" : String(result?.error || "入队未确认").slice(0, 500) });
        await checkpoint(targetId);
      }
      if (!stats.timeLimited && targets.length < batchSize) await checkpoint("");
      nextLocalRunAt = cursor.nextRunAt;
      await audit.record(auditEvent, stats);
      return Result.ok(stats);
    } finally { await release(); }
  }
  function runIfDue() {
    if (inFlight) return inFlight;
    if (now() < nextLocalRunAt) return Promise.resolve(Result.ok({ skipped: true, reason: "not_due" }));
    inFlight = reconcile().catch(error => {
      nextLocalRunAt = now() + intervalMs;
      reportError(error);
      return Result.fail(error, { code: errorCode });
    }).finally(() => { inFlight = null; });
    return inFlight;
  }
  return { runIfDue };
}
module.exports = { createLintReconciliationService };
