"use strict";

const ACTIVE_ISOLATION_STATUS = "active";

function normalizeCompanyProfileIsolation(value = {}) {
  if (!value || typeof value !== "object") return null;
  const status = cleanText(value.status).toLowerCase();
  const code = cleanText(value.code);
  const reason = cleanText(value.reason);
  if (status !== ACTIVE_ISOLATION_STATUS || !code || !reason) return null;
  return {
    schemaVersion: 1,
    status: ACTIVE_ISOLATION_STATUS,
    code,
    reason,
    severity: normalizeSeverity(value.severity),
    actor: cleanText(value.actor),
    isolatedAt: cleanText(value.isolatedAt),
    retryable: value.retryable !== false,
    evidenceRefs: uniqueStrings(value.evidenceRefs)
  };
}

function buildCompanyProfileIsolation({
  code,
  reason,
  severity = "high",
  actor = "",
  isolatedAt = "",
  retryable = true,
  evidenceRefs = []
} = {}) {
  return normalizeCompanyProfileIsolation({
    status: ACTIVE_ISOLATION_STATUS,
    code,
    reason,
    severity,
    actor,
    isolatedAt,
    retryable,
    evidenceRefs
  });
}

function applyCompanyProfileQualityIsolation(quality = {}, existingQuality = {}) {
  const isolation = normalizeCompanyProfileIsolation(existingQuality?.isolation);
  if (!isolation) return quality;
  const warnings = [
    ...(Array.isArray(quality.warnings) ? quality.warnings : [])
      .filter((warning) => cleanText(warning?.code) !== isolation.code),
    {
      code: isolation.code,
      message: isolation.reason,
      severity: isolation.severity,
      blocking: true
    }
  ];
  return {
    ...quality,
    blocking: true,
    isolation,
    warnings
  };
}

function isCompanyProfileRecordIsolated(record = {}) {
  return Boolean(
    record?.companyProfileQuality?.blocking === true
    && normalizeCompanyProfileIsolation(record.companyProfileQuality.isolation)
  );
}

function normalizeSeverity(value) {
  const severity = cleanText(value).toLowerCase();
  return ["critical", "high"].includes(severity) ? severity : "high";
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map(cleanText)
      .filter(Boolean)
  ));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  ACTIVE_ISOLATION_STATUS,
  applyCompanyProfileQualityIsolation,
  buildCompanyProfileIsolation,
  isCompanyProfileRecordIsolated,
  normalizeCompanyProfileIsolation
};
