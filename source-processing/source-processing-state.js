"use strict";

const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

const STATUS = Object.freeze({
  PENDING: "pending",
  FETCHED: "fetched",
  ACCEPTED: "accepted",
  REJECTED: "rejected",
  FAILED: "failed"
});

function createSourceProcessingAttempt(input = {}, { id, now } = {}) {
  const createdAt = String(input.createdAt || now?.() || new Date().toISOString());
  const status = normalizeStatus(input.status);
  return {
    id: String(input.id || id?.() || `source_attempt_${Date.now().toString(36)}`),
    ownerType: normalizeOwnerType(input.ownerType),
    ownerId: String(input.ownerId || "").trim(),
    sourceId: String(input.sourceId || "").trim(),
    url: String(input.url || "").trim(),
    status,
    fetchStatus: normalizeFetchStatus(input.fetchStatus || status),
    evaluationStatus: normalizeEvaluationStatus(input.evaluationStatus, status),
    adoptionStatus: normalizeAdoptionStatus(input.adoptionStatus, status),
    fieldMappings: normalizeFieldMappings(input.fieldMappings),
    lineage: normalizeLineage(input.lineage),
    error: String(input.error || input.evaluationReason || "").trim(),
    retryOf: String(input.retryOf || "").trim(),
    attemptNo: Math.max(1, Number.parseInt(input.attemptNo, 10) || 1),
    createdAt,
    updatedAt: String(input.updatedAt || createdAt)
  };
}

function normalizeStatus(value = "") {
  const status = String(value || "").trim().toLowerCase();
  return Object.values(STATUS).includes(status) ? status : STATUS.PENDING;
}

function normalizeOwnerType(value = "") {
  return String(value || "").trim() === "us_company" ? "us_company" : "entry";
}

function normalizeFetchStatus(value = "") {
  const status = String(value || "").trim().toLowerCase();
  if (status === STATUS.FAILED) return STATUS.FAILED;
  if ([STATUS.FETCHED, STATUS.ACCEPTED, STATUS.REJECTED].includes(status)) return STATUS.FETCHED;
  return STATUS.PENDING;
}

function normalizeEvaluationStatus(value = "", status = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (["supporting", STATUS.REJECTED].includes(normalized)) return normalized;
  if (status === STATUS.ACCEPTED) return "supporting";
  if (status === STATUS.REJECTED) return STATUS.REJECTED;
  return STATUS.PENDING;
}

function normalizeAdoptionStatus(value = "", status = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (["adopted", "not_adopted"].includes(normalized)) return normalized;
  return status === STATUS.ACCEPTED ? "adopted" : "not_adopted";
}

function normalizeFieldMappings(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => ({
      field: String(item?.field || "").trim(),
      label: String(item?.label || item?.field || "").trim()
    }))
    .filter((item) => item.field)
    .filter((item, index, all) => all.findIndex((other) => other.field === item.field) === index);
}

function normalizeLineage(value = {}) {
  const lineage = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    originalUrl: String(lineage.originalUrl || "").trim(),
    translatedFrom: String(lineage.translatedFrom || "").trim(),
    language: String(lineage.language || "").trim()
  };
}

function attachEvidenceFieldMappings(attempts = [], fieldEvidence = []) {
  const mappings = [];
  for (const field of Array.isArray(fieldEvidence) ? fieldEvidence : []) {
    for (const source of Array.isArray(field?.sources) ? field.sources : []) {
      mappings.push({
        sourceId: String(source?.sourceId || "").trim(),
        url: normalizeUrl(source?.sourcePath || source?.sourceUrl || source?.url || ""),
        field: String(field?.fieldKey || field?.field || "").trim(),
        label: String(field?.fieldLabel || field?.label || field?.fieldKey || "").trim()
      });
    }
  }
  return (Array.isArray(attempts) ? attempts : []).map((attempt) => {
    const url = normalizeUrl(attempt?.url || "");
    const matched = mappings.filter((item) => (
      (item.sourceId && item.sourceId === attempt?.sourceId)
      || (item.url && item.url === url)
    ));
    return {
      ...attempt,
      fieldMappings: normalizeFieldMappings([...(attempt?.fieldMappings || []), ...matched])
    };
  });
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

module.exports = {
  STATUS,
  attachEvidenceFieldMappings,
  createSourceProcessingAttempt,
  normalizeFieldMappings
};
