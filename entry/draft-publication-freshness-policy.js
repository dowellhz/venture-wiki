"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;
const FINANCING_RADAR_QUALITY_PROFILE = "financing_radar";
const FINANCING_PUBLICATION_EXPIRED_REASON = "financing-publication-window-expired";

function evaluateDraftPublicationFreshness(draft = {}, options = {}) {
  const qualityProfile = String(draft.qualityProfile || "").trim().toLowerCase();
  if (qualityProfile !== FINANCING_RADAR_QUALITY_PROFILE) {
    return { timeSensitive: false, expired: false, publishable: true };
  }
  const maxAgeDays = positiveDays(options.financingRadarPublicationMaxAgeDays, 7);
  const referenceAt = validTimestamp(draft.createdAt);
  if (!referenceAt) {
    return {
      timeSensitive: true,
      expired: false,
      publishable: true,
      undated: true,
      maxAgeDays,
      reason: "融资雷达草稿缺少创建时间，无法确认仍在发布窗口内"
    };
  }
  const referenceMs = Date.parse(referenceAt);
  const expiresAt = new Date(referenceMs + maxAgeDays * DAY_MS).toISOString();
  const nowMs = resolveNowMs(options.now);
  const expired = nowMs >= Date.parse(expiresAt);
  return {
    timeSensitive: true,
    expired,
    publishable: !expired,
    undated: false,
    maxAgeDays,
    referenceAt,
    expiresAt,
    ...(expired ? {
      reason: `融资雷达草稿已超过 ${maxAgeDays} 天发布窗口，继续发布已失去时效价值`
    } : {})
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
  DAY_MS,
  FINANCING_PUBLICATION_EXPIRED_REASON,
  FINANCING_RADAR_QUALITY_PROFILE,
  evaluateDraftPublicationFreshness
};
