"use strict";

const { Result } = require("../shared/result.js");

function createUsCompanyAdminActionDispatcher({
  runManualScan,
  addManualCompany,
  setEnabled,
  enrichCandidateAction,
  submitEvidenceUrls,
  enrichPendingCandidates,
  processExistingCandidatesAfterConfigChange,
  confirmLinkExisting,
  createIngestJob,
  reconcileIngestJobsAction,
  recoverCandidatesAction,
  processPendingDiscoveryEvents,
  archiveCandidate,
  archiveStaleLowConfidence,
  confirmChinaCompany,
  resetEntityIdentity,
  restoreChinaCompany
} = {}) {
  async function runAction(payload = {}) {
    const action = String(payload.action || "").trim();
    if (action === "scan") return runManualScan(payload);
    if (action === "add-company") return addManualCompany(payload);
    if (action === "start") return setEnabled(payload, "1");
    if (action === "stop") return setEnabled(payload, "0");
    if (action === "enrich-candidate") return enrichCandidateAction(payload);
    if (action === "submit-evidence-urls") return submitEvidenceUrls(payload);
    if (action === "enrich-pending") return enrichPendingCandidates(payload);
    if (action === "process-existing") return processExistingCandidatesAfterConfigChange(payload);
    if (action === "confirm-link-existing") return confirmLinkExisting(payload);
    if (action === "create-ingest-job") return createIngestJob(payload);
    if (action === "reconcile-ingest-jobs") return reconcileIngestJobsAction(payload);
    if (action === "recover-candidates") return recoverCandidatesAction(payload);
    if (action === "process-discovery-events") return processPendingDiscoveryEvents(payload);
    if (action === "archive-candidate") return archiveCandidate(payload);
    if (action === "archive-stale-low-confidence") return archiveStaleLowConfidence(payload);
    if (action === "confirm-china-company") return confirmChinaCompany(payload);
    if (action === "restore-china-company") return restoreChinaCompany(payload);
    if (action === "reset-entity-identity") return resetEntityIdentity(payload);
    return Result.fail("未知 US radar 操作");
  }

  return {
    runAction
  };
}

module.exports = {
  createUsCompanyAdminActionDispatcher
};
