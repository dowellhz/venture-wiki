"use strict";

const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");

const DEFAULT_NOTIFY_CLAIM_LIMIT = 200;
const DEFAULT_NOTIFY_CLAIM_TTL_MS = 30 * 60 * 1000;

function claimRadarFeishuNotificationState(financingRadar = {}, input = {}, options = {}) {
  const radar = normalizeRadar(financingRadar);
  const now = options.now || new Date().toISOString();
  const jobId = cleanId(input.jobId);
  const companyKey = normalizeRadarFeishuCompanyKey(input.companyKey || input.companyName);
  const key = radarFeishuNotifyKey({ jobId, companyKey });
  if (!key) return { claimed: false, alreadyNotified: false, reason: "missing-key", financingRadar };

  const notifiedJobIds = normalizeIdList(radar.feishuNotifiedJobIds);
  const notifiedCompanyKeys = normalizeCompanyList(radar.feishuNotifiedCompanyKeys);
  const claims = normalizeClaims(radar.feishuNotifyClaims);
  const existing = claims.find((claim) => claimMatches(claim, { key, jobId, companyKey }));
  if (existing) {
    const confirmed = existing.status === "notified";
    return { claimed: false, alreadyNotified: confirmed,
      reason: confirmed ? "already-notified" : existing.status === "notifying" ? "in-progress" : "delivery-uncertain",
      claim: existing, financingRadar };
  }
  if ((jobId && notifiedJobIds.includes(jobId)) || (companyKey && notifiedCompanyKeys.includes(companyKey))) {
    return { claimed: false, alreadyNotified: true, reason: "already-notified", financingRadar };
  }

  const nextClaim = {
    key,
    jobId,
    companyKey,
    status: "notifying",
    at: now,
    updatedAt: now
  };
  return {
    claimed: true,
    alreadyNotified: false,
    reason: "claimed",
    claim: nextClaim,
    financingRadar: {
      ...radar,
      feishuNotifiedJobIds: notifiedJobIds.slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
      feishuNotifiedCompanyKeys: notifiedCompanyKeys.slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
      feishuNotifyClaims: [
        nextClaim,
        ...claims.filter((claim) => !claimMatches(claim, { key, jobId, companyKey }))
      ].slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
      updatedAt: now
    }
  };
}

function completeRadarFeishuNotificationState(financingRadar = {}, input = {}, options = {}) {
  const radar = normalizeRadar(financingRadar);
  const now = options.now || new Date().toISOString();
  const jobId = cleanId(input.jobId);
  const companyKey = normalizeRadarFeishuCompanyKey(input.companyKey || input.companyName);
  const key = radarFeishuNotifyKey({ jobId, companyKey });
  const notifyResult = input.notifyResult || {};
  const claims = normalizeClaims(radar.feishuNotifyClaims);
  const notifiedJobIds = normalizeIdList(radar.feishuNotifiedJobIds);
  const notifiedCompanyKeys = normalizeCompanyList(radar.feishuNotifiedCompanyKeys);
  const status = input.deliveryStatus === "uncertain" ? "uncertain" : input.notified === false ? "failed" : "notified";
  const nextClaim = {
    key,
    jobId,
    companyKey,
    status,
    at: claims.find((claim) => claimMatches(claim, { key, jobId, companyKey }))?.at || now,
    updatedAt: now,
    sent: Number(notifyResult.sent || 0),
    failed: Number(notifyResult.failed || 0),
    skipped: Number(notifyResult.skipped || 0),
    error: notifyResult.error || ""
  };
  return {
    ...radar,
    feishuNotifiedJobIds: (status === "notified" && jobId
      ? [jobId, ...notifiedJobIds.filter((item) => item !== jobId)]
      : notifiedJobIds.filter(item => item !== jobId)).slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
    feishuNotifiedCompanyKeys: (status === "notified" && companyKey
      ? [companyKey, ...notifiedCompanyKeys.filter((item) => item !== companyKey)]
      : notifiedCompanyKeys.filter(item => item !== companyKey)).slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
    feishuNotifyClaims: [
      nextClaim,
      ...claims.filter((claim) => !claimMatches(claim, { key, jobId, companyKey }))
    ].slice(0, DEFAULT_NOTIFY_CLAIM_LIMIT),
    lastFeishuNotifyResult: {
      jobId, deliveryStatus: status,
      at: now,
      sent: notifyResult.sent || 0,
      failed: notifyResult.failed || 0,
      skipped: notifyResult.skipped || 0,
      error: notifyResult.error || ""
    },
    updatedAt: now
  };
}

function radarFeishuNotifyKey({ jobId = "", companyKey = "" } = {}) {
  const idValue = cleanId(jobId);
  if (idValue) return `job:${idValue}`;
  const normalizedCompany = normalizeRadarFeishuCompanyKey(companyKey);
  return normalizedCompany ? `company:${normalizedCompany}` : "";
}

function normalizeRadarFeishuCompanyKey(value) {
  return normalizeCompactCompanyName(value);
}

function normalizeRadar(value = {}) {
  return value && typeof value === "object" ? value : {};
}

function normalizeClaims(value) {
  return Array.isArray(value)
    ? value.filter((claim) => claim && typeof claim === "object")
    : [];
}

function normalizeIdList(value) {
  return Array.isArray(value)
    ? value.map(cleanId).filter(Boolean)
    : [];
}

function normalizeCompanyList(value) {
  return Array.isArray(value)
    ? value.map(normalizeRadarFeishuCompanyKey).filter(Boolean)
    : [];
}

function claimMatches(claim = {}, target = {}) {
  return Boolean(
    (target.key && claim.key === target.key)
    || (target.jobId && claim.jobId === target.jobId)
    || (target.companyKey && claim.companyKey === target.companyKey)
  );
}

function cleanId(value) {
  return String(value || "").trim();
}

module.exports = {
  DEFAULT_NOTIFY_CLAIM_TTL_MS,
  claimRadarFeishuNotificationState,
  completeRadarFeishuNotificationState,
  normalizeRadarFeishuCompanyKey,
  radarFeishuNotifyKey
};
