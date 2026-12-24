"use strict";

const { normalizeGroundingText } = require("./prospectus-fact-audit-grounding-service.js");

function mergeFactAudits(audits = []) {
  const findings = [];
  for (const finding of audits.flatMap((audit) => audit.findings || [])) {
    const duplicateIndex = findings.findIndex((existing) => findingsOverlap(existing, finding));
    if (duplicateIndex < 0) findings.push(finding);
    else findings[duplicateIndex] = mergeOverlappingFindings(findings[duplicateIndex], finding);
  }
  const blockingFindings = findings.filter((item) => ["critical", "high"].includes(item.severity));
  return {
    ok: blockingFindings.length === 0,
    findings,
    blockingFindings,
    checked: Array.from(new Set(audits.flatMap((audit) => audit.checked || []))).slice(0, 36),
    limitations: Array.from(new Set(audits.flatMap((audit) => audit.limitations || []))).slice(0, 24)
  };
}

function findingsOverlap(left = {}, right = {}) {
  const leftMatch = normalizeGroundingText(left.reportMatch || left.reportClaim || left.problem);
  const rightMatch = normalizeGroundingText(right.reportMatch || right.reportClaim || right.problem);
  if (!leftMatch || !rightMatch) return false;
  if (left.category !== right.category) return sameValuationRemediationDomain(left, right, leftMatch, rightMatch);
  return leftMatch === rightMatch
    || (Math.min(leftMatch.length, rightMatch.length) >= 12
      && (leftMatch.includes(rightMatch) || rightMatch.includes(leftMatch)));
}

function mergeOverlappingFindings(left, right) {
  const strongest = severityRank(right.severity) > severityRank(left.severity) ? right : left;
  const other = strongest === left ? right : left;
  const reportMatch = shortestLocatedMatch(left.reportMatch, right.reportMatch)
    || strongest.reportMatch
    || other.reportMatch;
  return {
    ...other,
    ...strongest,
    category: sameValuationRemediationDomain(left, right) ? "valuation" : strongest.category,
    reportMatch,
    evidencePage: Number(strongest.evidencePage || other.evidencePage || 0),
    evidenceMatch: strongest.evidenceMatch || other.evidenceMatch || "",
    evidence: strongest.evidence || other.evidence || "",
    requiredCorrection: strongest.requiredCorrection || other.requiredCorrection || "",
    factIds: strongest.factIds?.length ? strongest.factIds : other.factIds || [],
    reportedValue: strongest.reportedValue || other.reportedValue || "",
    patch: strongest.patch || other.patch || null,
    duplicateCodes: Array.from(new Set([
      ...(left.duplicateCodes || []),
      ...(right.duplicateCodes || []),
      left.code,
      right.code
    ].filter(Boolean)))
  };
}

function sameValuationRemediationDomain(left = {}, right = {}, leftMatch = "", rightMatch = "") {
  const categories = new Set([left.category, right.category]);
  if (!categories.has("valuation") || !categories.has("numerical")) return false;
  const first = leftMatch || normalizeGroundingText(left.reportMatch || left.reportClaim || left.problem);
  const second = rightMatch || normalizeGroundingText(right.reportMatch || right.reportClaim || right.problem);
  if (!first || !second || first !== second) return false;
  return /bear[\s\S]*base[\s\S]*bull|估值|倍数|股权价值|企業價值|企业价值/iu.test(`${left.reportMatch || ""}\n${right.reportMatch || ""}`);
}

function shortestLocatedMatch(left = "", right = "") {
  return [String(left || "").trim(), String(right || "").trim()]
    .filter((value) => value.length >= 8)
    .sort((a, b) => a.length - b.length)[0] || "";
}

function severityRank(value) {
  return { low: 1, medium: 2, high: 3, critical: 4 }[value] || 0;
}

module.exports = {
  findingsOverlap,
  mergeFactAudits,
  sameValuationRemediationDomain
};
