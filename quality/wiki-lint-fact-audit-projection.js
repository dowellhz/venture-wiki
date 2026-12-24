"use strict";
const { createHash } = require("node:crypto");
const { buildFinding } = require("./wiki-lint-finding-model.js");
const { buildReviewFindingInput, validateReviewCoverage, normalizeReviewItem } = require("./wiki-lint-ai-review-service.js");

function buildFactAuditFinding({ expectedSnapshot, reviews, jobId }, now = () => new Date().toISOString()) {
  const { entry } = expectedSnapshot;
  validateReviewCoverage(reviews, [normalizeReviewItem(expectedSnapshot)]);
  const review = reviews[0];
  const input = buildReviewFindingInput(review, new Map([[entry.id, entry]]))[0] || {
    category: "cross_page_contradiction", severity: "info", targetType: "entry", targetId: entry.id,
    title: entry.title || "", message: "本次送审内容未发现明确事实冲突。", candidates: [], detail: { reviewedBy: "ai" }
  };
  const finding = buildFinding(input, { id: () => `lint_fact_audit_${createHash("sha256").update(entry.id).digest("hex")}`, now });
  return { ...finding, status: review.hasConflict ? "open" : "resolved", resolvedAt: review.hasConflict ? "" : now(),
    detail: { ...finding.detail, auditProjection: { version: 1, jobId, scope: "submitted_content" } } };
}
module.exports = { buildFactAuditFinding };
