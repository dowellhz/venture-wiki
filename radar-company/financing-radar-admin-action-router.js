"use strict";

const { Result } = require("../shared/result.js");
const { localRadarWriteError } = require("./financing-radar-storage-capabilities.js");

function createFinancingRadarAdminActionRouter(deps) {
  return async function runAction(payload = {}, execution = {}) {
    const action = String(payload.action || "").trim();
    if (action === "stop") return deps.stopScan(payload);
    if (!deps.postgresWikiStore || deps.postgresWikiStore.isEnabled?.() === false) {
      const error = localRadarWriteError(action);
      return Result.fail(error, { code: error.code, retryable: false });
    }
    if (action === "list-retained-evidence") return deps.evidenceRecoveryReview.listRetainedSources(payload);
    if (action === "read-retained-evidence") return deps.evidenceRecoveryReview.readRetainedSource(payload);
    if (action === "preview-source-recovery-retry") return deps.sourceRetryAdmin.preview(payload);
    if (action === "grant-source-recovery-retry") return deps.sourceRetryAdmin.grant(payload, execution);
    if (action === "confirm-evidence-recovery-review") return deps.evidenceRecoveryReview.confirm(payload, execution);
    if (action === "preview-evidence-recovery") return deps.evidenceRecoveryReview.preview(payload);
    if (action === "preview-historical-recovery") return deps.historicalRecovery.preview(payload);
    if (action === "grant-historical-recovery") return deps.historicalRecovery.grant(payload);
    if (action === "retry-recovery") return deps.recoveryAdmin.retry(payload);
    if (action === "confirm-notification-delivered" || action === "retry-notification-after-verification") {
      return deps.notificationReconciliation.reconcile({
        ...payload,
        actor: String(execution.actor || "").trim()
      });
    }
    if (action === "start") return deps.startScan(payload);
    if (action === "scan") return deps.runManualScan(payload);
    if (action === "retry-failed" || action === "retry-candidate") return deps.requeueFailedCandidates(action, payload);
    if (action === "restore-deleted-candidate") return deps.restoreDeletedCandidate(payload);
    if (action === "submit-evidence-urls") return deps.submitEvidenceUrls(payload, execution);
    if (action === "reevaluate-evidence") return deps.reevaluateEvidence(payload, execution);
    if (action === "clear-failed") return deps.clearFailedCandidates(action, payload);
    if (action === "reset-stuck") return deps.resetStuckCandidates(action, payload);
    return Result.fail("未知雷达操作");
  };
}

module.exports = { createFinancingRadarAdminActionRouter };
