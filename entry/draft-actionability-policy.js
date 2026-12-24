"use strict";

const { evaluateDraftPublicationFreshness } = require("./draft-publication-freshness-policy.js");
const { evaluateDraftReviewRetention } = require("./draft-review-retention-policy.js");

const TERMINAL_DRAFT_STATUSES = new Set([
  "published", "rejected", "archived", "removed", "discarded", "cancelled",
  "已发布", "已退回", "已归档"
]);

function evaluateDraftActionability(draft = {}, options = {}) {
  if (!draft || typeof draft !== "object" || !String(draft.id || "").trim()) {
    return { actionable: false, reason: "invalid_draft" };
  }
  const lifecycleStatus = normalizeStatus(draft.lifecycleStatus);
  const status = normalizeStatus(draft.status);
  if (TERMINAL_DRAFT_STATUSES.has(lifecycleStatus) || TERMINAL_DRAFT_STATUSES.has(status)) {
    return { actionable: false, reason: "terminal_status" };
  }
  const reviewRetention = evaluateDraftReviewRetention(draft, options);
  if (reviewRetention.expired) {
    return { actionable: false, reason: "review_retention_expired", reviewRetention };
  }
  const publicationFreshness = evaluateDraftPublicationFreshness(draft, options);
  if (!publicationFreshness.publishable) {
    return {
      actionable: false,
      reason: "publication_expired",
      publicationFreshness
    };
  }
  return { actionable: true, reason: "active", publicationFreshness };
}

function isDraftActionable(draft = {}, options = {}) {
  return evaluateDraftActionability(draft, options).actionable;
}

function normalizeStatus(value) {
  return String(value || "").trim().toLowerCase();
}

module.exports = {
  TERMINAL_DRAFT_STATUSES,
  evaluateDraftActionability,
  isDraftActionable
};
