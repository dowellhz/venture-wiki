"use strict";

const { hashDocumentValue, normalizeDocumentText } = require("../shared/document-analysis-utils.js");
const { SYSTEMIC_AUDIT_CODES, shouldAttemptProspectusRepair } = require("./prospectus-review-disposition-service.js");

const DEFAULT_REPAIR_POLICY = Object.freeze({
  maxTotalAttempts: 4,
  maxStructuralAttempts: 1,
  maxFactAttemptsPerFingerprint: 1
});

function createProspectusRepairController(options = {}) {
  const policy = { ...DEFAULT_REPAIR_POLICY, ...(options || {}) };
  const factAttempts = new Map();
  let structuralAttempts = 0;
  let totalAttempts = 0;

  function next(state = {}) {
    if (totalAttempts >= policy.maxTotalAttempts) {
      return exhausted("total_repair_budget_exhausted");
    }
    const blockers = activeFactBlockers(state.factAudit);
    if (blockers.length) {
      const eligible = blockers.filter((finding) => (
        (factAttempts.get(fingerprintProspectusFinding(finding)) || 0) < policy.maxFactAttemptsPerFingerprint
      ));
      if (!eligible.length) return exhausted("fact_fingerprint_budget_exhausted");
      const fingerprints = eligible.map(fingerprintProspectusFinding);
      for (const fingerprint of fingerprints) {
        factAttempts.set(fingerprint, (factAttempts.get(fingerprint) || 0) + 1);
      }
      totalAttempts += 1;
      return {
        kind: "fact",
        repairAttempt: totalAttempts,
        targetFindings: eligible,
        fingerprints
      };
    }
    if (!shouldAttemptProspectusRepair(state)) return exhausted("no_repairable_findings");
    if (structuralAttempts >= policy.maxStructuralAttempts) {
      return exhausted("structural_repair_budget_exhausted");
    }
    structuralAttempts += 1;
    totalAttempts += 1;
    return {
      kind: "structure",
      repairAttempt: totalAttempts,
      targetFindings: [],
      fingerprints: []
    };
  }

  function snapshot() {
    return {
      totalAttempts,
      structuralAttempts,
      factAttemptCount: Array.from(factAttempts.values()).reduce((sum, count) => sum + count, 0),
      attemptedFactFingerprints: Array.from(factAttempts.keys())
    };
  }

  return { next, snapshot };
}

function activeFactBlockers(factAudit = null) {
  return (Array.isArray(factAudit?.blockingFindings) ? factAudit.blockingFindings : [])
    .filter((finding) => !SYSTEMIC_AUDIT_CODES.has(String(finding?.code || "").trim().toLowerCase()));
}

function fingerprintProspectusFinding(finding = {}) {
  const value = [
    String(finding.code || "fact_audit_finding").trim().toLowerCase(),
    normalizeDocumentText(finding.reportMatch || finding.reportClaim || ""),
    Number(finding.evidencePage || 0),
    normalizeDocumentText(finding.evidenceMatch || "")
  ].join("\n");
  return hashDocumentValue(value, "prospectus_finding");
}

function exhausted(reason) {
  return { kind: "none", reason, targetFindings: [], fingerprints: [] };
}

module.exports = {
  DEFAULT_REPAIR_POLICY,
  activeFactBlockers,
  createProspectusRepairController,
  fingerprintProspectusFinding
};
