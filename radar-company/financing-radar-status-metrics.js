"use strict";

function buildFinancingRadarStatusMetrics(candidates = []) {
  const historical = candidates.filter((item) => ["published", "archived", "failed"].includes(item.workflow?.outcome));
  const active = candidates.filter((item) => !["published", "archived", "failed"].includes(item.workflow?.outcome));
  const recentFailureThreshold = Date.now() - 24 * 60 * 60 * 1000;
  return {
    totalCandidates: candidates.length,
    activeCandidates: candidates.length - historical.length,
    historicalCandidates: historical.length,
    semanticPending: active.filter((item) => ["pending", "warning"].includes(item.semanticNormalization?.status)).length,
    evidencePending: active.filter((item) => item.workflow?.stage === "evidence_pending").length,
    draftRecoverable: active.filter((item) => item.workflow?.stage === "draft_recoverable").length,
    manualReview: active.filter((item) => item.workflow?.stage === "manual_review").length,
    published: candidates.filter((item) => item.workflow?.outcome === "published").length,
    archived: candidates.filter((item) => item.workflow?.outcome === "archived").length,
    newCompanies: candidates.filter((item) => String(item.status || "").includes("新公司")).length,
    existingCompanies: candidates.filter((item) => String(item.status || "").includes("已存在")).length,
    autoIngestSucceeded: candidates.filter((item) => item.autoIngestStatus === "succeeded").length,
    autoIngestRunning: candidates.filter((item) => item.autoIngestStatus === "running").length,
    autoIngestRetrying: candidates.filter((item) => item.autoIngestStatus === "retrying").length,
    autoIngestFailed: candidates.filter((item) => item.autoIngestStatus === "failed" && item.workflow?.outcome !== "blocked").length,
    unresolvedTerminalFailures: candidates.filter((item) => (
      (item.workflow?.outcome === "failed" || item.autoIngestStatus === "failed")
      && !["published", "archived", "blocked"].includes(item.workflow?.outcome)
      && item.status !== "已归档"
    )).length,
    recentAutoIngestFailed: candidates.filter((item) => {
      if (item.autoIngestStatus !== "failed" || item.workflow?.outcome === "blocked") return false;
      const updatedAt = Date.parse(item.updatedAt || item.autoIngestAt || "");
      return Number.isFinite(updatedAt) && updatedAt >= recentFailureThreshold;
    }).length,
    autoIngestBlocked: candidates.filter((item) => item.autoIngestBlock?.blocked).length,
    feishuNotified: candidates.filter((item) => item.feishuNotifiedAt).length
  };
}

module.exports = { buildFinancingRadarStatusMetrics };
