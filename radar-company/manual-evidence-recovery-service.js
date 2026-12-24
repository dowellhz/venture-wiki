"use strict";
const { Result } = require("../shared/result.js");
const { createAbortError, throwIfAborted } = require("../storage/jobs/job-abort.js");
const { reserveManualEvidenceRecovery } = require("./manual-evidence-recovery-policy.js");
function createManualEvidenceRecoveryService({ store, workService, supplement, reevaluate, sourceRecovery, now = Date.now }) {
  let running = false, stopping = false, activeController;
  let activeDone = Promise.resolve();
  let afterCandidateKey = "";
  async function consumePending(config = {}) {
    if (stopping || running || !store?.listManualEvidenceRecoveryCandidates) return Result.ok({ consumed: false });
    running = true;
    const controller = new AbortController();
    activeController = controller;
    let finish;
    activeDone = new Promise(resolve => { finish = resolve; });
    let sources;
    try {
      if (sourceRecovery) sources = await sourceRecovery.consume({ signal: controller.signal });
      for (let page = 0; page < 5; page++) {
        throwIfAborted(controller.signal);
        const records = await store.listManualEvidenceRecoveryCandidates({ afterCandidateKey });
        throwIfAborted(controller.signal);
        if (!records.length) { afterCandidateKey = ""; break; }
        for (const record of records) {
          throwIfAborted(controller.signal);
          afterCandidateKey = record.candidateKey || record.candidateId;
          if (!reserveManualEvidenceRecovery(record.checkpoint, now()).ok) continue;
          const result = await workService.run(record.candidateId, (candidate, context) =>
            context.manualEvidenceRecoveryMode === "reevaluate"
              ? reevaluate(candidate, config, context)
              : supplement(candidate, { urls: context.manualEvidenceRecoveryUrls }, config, context), { resumeManualEvidence: true, signal: controller.signal });
          if (result.code === "RADAR_MANUAL_EVIDENCE_BUSY" || result.code === "RADAR_EVIDENCE_RECOVERY_NOT_DUE") continue;
          return Result.ok({ consumed: true, result, ...(sources ? { sources } : {}) });
        }
        if (records.length < 100) { afterCandidateKey = ""; break; }
      }
      return Result.ok({ consumed: false, ...(sources ? { sources } : {}) });
    } catch (error) { return Result.fail(error, { consumed: false, ...(sources ? { sources } : {}) }); }
    finally { running = false; activeController = null; finish(); }
  }
  async function stop() {
    stopping = true;
    activeController?.abort(createAbortError("融资雷达恢复正在停止"));
    await activeDone;
    await sourceRecovery?.stop();
  }
  return { consumePending, stop };
}
module.exports = { createManualEvidenceRecoveryService };
