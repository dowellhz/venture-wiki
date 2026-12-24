"use strict";
const { randomUUID } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
function createManualEvidenceSourceRecoveryService({ sourceStore, store, newAttemptId = randomUUID }) {
  let running = false;
  async function consume({ signal } = {}) {
    if (running) return Result.ok({ scanned: 0, retained: 0, failures: [] });
    running = true;
    const failures = [], blockedIds = []; let retained = 0, scanned = 0, restored = 0, deferred = 0, blocked = 0;
    try {
      throwIfAborted(signal);
      if (!store?.retainManualEvidenceSource) throw new Error("独立来源保留仓储不可用");
      const ids = await sourceStore.listSourceRetentionIntents({ limit: 20, scanLimit: 200 });
      for (const id of ids) {
        throwIfAborted(signal); scanned++;
        let claim;
        try {
          const intent = await sourceStore.readSourceRetentionIntent(id);
          if (!store.claimManualEvidenceSourceRecovery || !store.finishManualEvidenceSourceRecovery) throw new Error("来源回填重试仓储不可用");
          const reserved = await store.claimManualEvidenceSourceRecovery(intent, newAttemptId());
          if (!reserved.ok) throw new Error(reserved.error);
          if (reserved.completed) {
            const acknowledgement = await acknowledge(intent, id);
            if (acknowledgement.blocked) { blocked++; blockedIds.push(id); }
            else if (acknowledgement.deferred) deferred++; else retained++;
            continue;
          }
          if (!reserved.claimed) { if (reserved.blocked) { blocked++; blockedIds.push(id); } else deferred++; continue; }
          claim = reserved.claim;
          await sourceStore.readRadarCandidateSourceSnapshot(intent.sourceSnapshot, { signal });
          throwIfAborted(signal);
          const saved = await store.retainManualEvidenceSource(intent.identity, {
            sourceTextRef: intent.sourceSnapshot.ref, sourceTextSnapshot: intent.sourceSnapshot,
            sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: []
          }, "本地来源恢复记录回填");
          if (!saved.ok || saved.receipt?.candidateKey !== intent.identity.candidateKey
            || ["ref", "digest", "byteSize"].some(key => saved.receipt?.sourceSnapshot?.[key] !== intent.sourceSnapshot[key])) {
            throw new Error(saved.error || "来源保留回执未确认");
          }
          if (intent.version === 2) {
            if (!store.restoreManualEvidenceSourceProgress) throw new Error("来源阶段恢复仓储不可用");
            const stage = await store.restoreManualEvidenceSourceProgress(intent);
            if (!stage.ok) throw new Error(stage.error);
            if (stage.disposition === "deferred") {
              const waiting = await store.finishManualEvidenceSourceRecovery(claim, { status: "deferred", nextAttemptAt: stage.nextAttemptAt });
              if (!waiting.ok) throw new Error(waiting.error);
              claim = null; deferred++; continue;
            }
            if (stage.restored) restored++;
          }
          const finished = await store.finishManualEvidenceSourceRecovery(claim, { status: "completed" });
          if (!finished.ok) throw new Error(finished.error);
          claim = null;
          const acknowledgement = await acknowledge(intent, id);
          if (acknowledgement.blocked) { blocked++; blockedIds.push(id); }
          else if (acknowledgement.deferred) deferred++; else retained++;
        } catch (error) {
          if (claim) {
            try {
              const failed = await store.finishManualEvidenceSourceRecovery(claim, { status: "failed", error: error.message || String(error) });
              if (!failed.ok) error.message = `${error.message}; 重试记录未确认: ${failed.error}`;
            } catch (recordError) { error.message = `${error.message}; 重试记录未确认: ${recordError.message}`; }
          }
          failures.push({ id, error: String(error.message || error).slice(0, 500) });
          throwIfAborted(signal);
        }
      }
      await sourceStore.commitSourceRetentionScan?.();
      return Result.ok({ scanned, retained, restored, deferred, blocked, blockedIds, failures });
    } catch (error) {
      try { await sourceStore.closeSourceRetentionScan?.(); }
      catch (closeError) { error.message = `${error.message}; 扫描游标重置失败: ${closeError.message}`; }
      return Result.fail(error, { scanned, retained, restored, deferred, blocked, blockedIds,
        failures: [...failures, { error: String(error.message || error).slice(0, 500) }] });
    }
    finally { running = false; }
  }
  async function acknowledge(intent, id) {
    if (!store.claimManualEvidenceSourceAcknowledgement) throw new Error("来源本地确认重试仓储不可用");
    const reserved = await store.claimManualEvidenceSourceAcknowledgement(intent, newAttemptId());
    if (!reserved.ok) throw new Error(reserved.error);
    if (reserved.completed) return { acknowledged: true };
    if (!reserved.claimed) return reserved.blocked ? { blocked: true } : { deferred: true };
    try {
      await sourceStore.acknowledgeSourceRetentionIntent(id);
      const finished = await store.finishManualEvidenceSourceRecovery(reserved.claim, { status: "completed" });
      if (!finished.ok) throw new Error(finished.error);
      return { acknowledged: true };
    } catch (error) {
      try {
        const failed = await store.finishManualEvidenceSourceRecovery(reserved.claim, { status: "failed", error: error.message || String(error) });
        if (!failed.ok) error.message = `${error.message}; 确认重试记录未保存: ${failed.error}`;
      } catch (recordError) { error.message = `${error.message}; 确认重试记录未保存: ${recordError.message}`; }
      throw error;
    }
  }
  return { consume, stop: () => sourceStore.closeSourceRetentionScan() };
}
module.exports = { createManualEvidenceSourceRecoveryService };
