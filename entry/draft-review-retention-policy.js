"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DRAFT_REVIEW_RETENTION_DAYS = 7;
const DRAFT_REVIEW_RETENTION_EXPIRED_REASON = "draft-review-retention-expired";

function evaluateDraftReviewRetention(draft = {}, options = {}) {
  const maxAgeDays = positiveDays(options.draftReviewRetentionDays, DEFAULT_DRAFT_REVIEW_RETENTION_DAYS);
  const referenceAt = validTimestamp(draft.createdAt);
  if (!referenceAt) return { expired: false, undated: true, maxAgeDays };
  const expiresAt = new Date(Date.parse(referenceAt) + maxAgeDays * DAY_MS).toISOString();
  const expired = resolveNowMs(options.now) >= Date.parse(expiresAt);
  return {
    expired,
    undated: false,
    maxAgeDays,
    referenceAt,
    expiresAt,
    ...(expired ? { reason: `草稿已超过 ${maxAgeDays} 天待办保留期，继续处理已失去时效价值` } : {})
  };
}

function positiveDays(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.floor(parsed));
}

function validTimestamp(value) {
  const text = String(value || "").trim();
  return text && Number.isFinite(Date.parse(text)) ? new Date(Date.parse(text)).toISOString() : "";
}

function resolveNowMs(now) {
  const value = typeof now === "function" ? now() : (now || Date.now());
  const parsed = value instanceof Date ? value.getTime() : (typeof value === "number" ? value : Date.parse(value));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

module.exports = {
  DEFAULT_DRAFT_REVIEW_RETENTION_DAYS,
  DRAFT_REVIEW_RETENTION_EXPIRED_REASON,
  evaluateDraftReviewRetention
};
