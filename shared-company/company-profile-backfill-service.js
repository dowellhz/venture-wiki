"use strict";

const {
  stableHash
} = require("./company-profile-mode-service.js");
const { Result } = require("../shared/result.js");

function buildCompanyProfileBackfillCandidate(record = {}, {
  library = "company",
  projectRecord
} = {}) {
  if (typeof projectRecord !== "function") {
    throw new TypeError("projectRecord must be provided");
  }
  const original = clone(record);
  const generatedAt = record.updatedAt || record.updated_at || "";
  const next = projectRecord(record, { mode: "write", generatedAt });
  const beforeHash = stableHash(original);
  const afterHash = stableHash(next);
  return {
    library,
    id: String(record.id || "").trim(),
    title: String(record.title || record.nameEn || record.companyName || "").trim(),
    beforeHash,
    afterHash,
    changed: beforeHash !== afterHash,
    sourceRevision: String(next.companyProfile?.sourceRevision || "").trim(),
    projectedFields: Array.isArray(next.companyProfileProjection?.projectedFields)
      ? next.companyProfileProjection.projectedFields
      : [],
    before: original,
    next
  };
}

function summarizeCompanyProfileBackfill(results = []) {
  return {
    total: results.length,
    changed: results.filter((item) => item.changed).length,
    unchanged: results.filter((item) => !item.changed).length,
    written: results.filter((item) => item.written).length,
    failed: results.filter((item) => item.ok === false).length,
    company: results.filter((item) => item.library === "company").length,
    overseas: results.filter((item) => item.library === "overseas").length
  };
}

function publicBackfillResult(candidate = {}, extra = {}) {
  const payload = {
    library: candidate.library,
    id: candidate.id,
    title: candidate.title,
    changed: candidate.changed,
    written: Boolean(extra.written),
    versionRecorded: Boolean(extra.versionRecorded),
    beforeHash: candidate.beforeHash,
    afterHash: candidate.afterHash,
    sourceRevision: candidate.sourceRevision,
    projectedFields: candidate.projectedFields
  };
  return extra.ok === false
    ? Result.fail(extra.error, payload)
    : Result.ok(payload);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

module.exports = {
  buildCompanyProfileBackfillCandidate,
  publicBackfillResult,
  summarizeCompanyProfileBackfill
};
