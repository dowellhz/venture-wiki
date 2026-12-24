"use strict";

const { createHash } = require("node:crypto");

const COMPANY_PROFILE_V2_MODES = Object.freeze({
  OFF: "off",
  SHADOW: "shadow",
  WRITE: "write"
});

function normalizeCompanyProfileV2Mode(value, fallback = COMPANY_PROFILE_V2_MODES.OFF) {
  const mode = String(value || "").trim().toLowerCase();
  return Object.values(COMPANY_PROFILE_V2_MODES).includes(mode) ? mode : fallback;
}

function applyCompanyProfileMode({
  originalRecord = {},
  projectedRecord = {},
  mode = COMPANY_PROFILE_V2_MODES.WRITE,
  library = "company",
  recordShadowDrift = null
} = {}) {
  const normalizedMode = normalizeCompanyProfileV2Mode(mode);
  if (normalizedMode === COMPANY_PROFILE_V2_MODES.OFF) return originalRecord;
  if (normalizedMode === COMPANY_PROFILE_V2_MODES.WRITE) return projectedRecord;
  const drift = buildCompanyProfileShadowDrift(originalRecord, projectedRecord, { library });
  if (drift.changed && typeof recordShadowDrift === "function") {
    Promise.resolve(recordShadowDrift(drift)).catch(() => {});
  }
  return originalRecord;
}

function buildCompanyProfileShadowDrift(originalRecord = {}, projectedRecord = {}, {
  library = "company"
} = {}) {
  const beforeHash = stableHash(originalRecord);
  const afterHash = stableHash(projectedRecord);
  const currentSections = originalRecord.sections || {};
  const projectedSections = projectedRecord.sections || {};
  const sectionKeys = Array.from(new Set([
    ...Object.keys(currentSections),
    ...Object.keys(projectedSections)
  ]));
  return {
    schemaVersion: 1,
    library,
    entryId: String(originalRecord.id || projectedRecord.id || "").trim(),
    title: String(
      originalRecord.title
      || originalRecord.nameEn
      || projectedRecord.title
      || projectedRecord.nameEn
      || ""
    ).trim(),
    changed: beforeHash !== afterHash,
    beforeHash,
    afterHash,
    storedSourceRevision: String(originalRecord.companyProfile?.sourceRevision || "").trim(),
    projectedSourceRevision: String(projectedRecord.companyProfile?.sourceRevision || "").trim(),
    projectedFields: Array.isArray(projectedRecord.companyProfileProjection?.projectedFields)
      ? projectedRecord.companyProfileProjection.projectedFields
      : [],
    changedSectionKeys: sectionKeys.filter((key) => (
      stableSerialize(currentSections[key]) !== stableSerialize(projectedSections[key])
    ))
  };
}

function createCompanyProfileV2RuntimeOptions({
  config = {},
  appendAuditEvent = async () => {},
  library = "company"
} = {}) {
  const effectiveConfig = config || {};
  return {
    mode: normalizeCompanyProfileV2Mode(effectiveConfig.mode),
    recordShadowDrift: (drift) => appendAuditEvent("company.profile_v2.shadow_drift", {
      actor: effectiveConfig.actor || "company-profile-v2-shadow",
      ...drift,
      library
    })
  };
}

function stableHash(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableSerialize(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

module.exports = {
  COMPANY_PROFILE_V2_MODES,
  applyCompanyProfileMode,
  buildCompanyProfileShadowDrift,
  createCompanyProfileV2RuntimeOptions,
  normalizeCompanyProfileV2Mode,
  stableHash,
  stableSerialize
};
