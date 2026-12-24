"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
function semanticScopeRevision(findings = []) {
  return createHash("sha256").update(stableSerialize(findings)).digest("hex");
}
function projectSemanticFindingReviews(findings, reviews, { jobId, inputRevision, at }) {
  return findings.map(finding => {
    const decision = reviews.find(review => review.findingId === finding.id);
    if (!decision || finding.status !== "open" || finding.detail?.remediationApplied?.requiresReaudit !== true) {
      throw new Error("语义复检原问题状态不匹配");
    }
    const resolved = decision.status === "resolved";
    return { ...finding, status: resolved ? "resolved" : "open", resolvedAt: resolved ? at : "", updatedAt: at,
      detail: { ...finding.detail,
        remediationApplied: { ...finding.detail.remediationApplied, requiresReaudit: decision.status === "insufficient_evidence" },
        semanticReview: { version: 1, jobId, inputRevision, checkedAt: at, repairExecutionId: finding.detail.remediationApplied.executionId, ...decision } } };
  });
}
module.exports = { semanticScopeRevision, projectSemanticFindingReviews };
