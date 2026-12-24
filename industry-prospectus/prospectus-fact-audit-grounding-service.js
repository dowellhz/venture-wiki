"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

function groundFactAuditFinding(finding = {}, draftReport = "") {
  if (finding.actionable === false || hasNoCorrection(finding.requiredCorrection)) {
    return { status: "non_actionable", reportMatch: "" };
  }
  const report = String(draftReport || "");
  const suppliedMatch = String(finding.reportMatch || "").trim();
  const claim = String(finding.reportClaim || "").trim();
  if (!report || (!suppliedMatch && !claim)) return { status: "unverified", reportMatch: "" };
  if (suppliedMatch && report.includes(suppliedMatch)) return { status: "exact", reportMatch: suppliedMatch };
  if (claim && report.includes(claim)) return { status: "exact", reportMatch: claim };
  const reportMatch = selectGroundedReportWindow(report, suppliedMatch)
    || selectGroundedReportWindow(report, claim);
  return reportMatch
    ? { status: "resolved", reportMatch }
    : { status: "unverified", reportMatch: "" };
}

function groundFactAuditEvidence(finding = {}, { pages = [], researchDossier = {} } = {}) {
  const basis = singleLine(finding.evidenceBasis).toLowerCase();
  if (basis === "calculation" && ["numerical", "valuation"].includes(singleLine(finding.category).toLowerCase())) {
    return { status: "calculation", evidenceMatch: singleLine(finding.evidenceMatch) };
  }
  const evidenceMatch = String(finding.evidenceMatch || "").trim();
  if (!evidenceMatch) return { status: "unverified", evidenceMatch: "" };
  if (basis === "dossier") {
    const dossierText = normalizeGroundingText(JSON.stringify(researchDossier || {}));
    return dossierText.includes(normalizeGroundingText(evidenceMatch))
      ? { status: "exact", evidenceMatch }
      : { status: "unverified", evidenceMatch: "" };
  }
  const evidencePage = Number(finding.evidencePage || 0);
  const page = (Array.isArray(pages) ? pages : []).find((item) => Number(item?.page) === evidencePage);
  if (!page) return { status: "unverified", evidenceMatch: "" };
  return normalizeGroundingText(page.text).includes(normalizeGroundingText(evidenceMatch))
    ? { status: "exact", evidenceMatch, evidencePage }
    : { status: "unverified", evidenceMatch: "" };
}

function selectGroundedReportWindow(markdown = "", claim = "") {
  const lines = String(markdown || "").split("\n");
  const anchors = extractClaimAnchors(claim);
  if (!anchors.length) return "";
  const scores = lines.map((line) => scoreLine(line, anchors));
  let best = { score: 0, start: -1, end: -1 };
  for (let start = 0; start < lines.length; start += 1) {
    let score = 0;
    for (let end = start; end < Math.min(lines.length, start + 5); end += 1) {
      score += scores[end];
      const nonEmptyCount = lines.slice(start, end + 1).filter((line) => line.trim()).length;
      const adjusted = score - Math.max(0, nonEmptyCount - 1);
      if (adjusted > best.score) best = { score: adjusted, start, end };
    }
  }
  if (best.score < 10) return "";
  while (best.start < best.end && !lines[best.start].trim()) best.start += 1;
  while (best.end > best.start && !lines[best.end].trim()) best.end -= 1;
  return lines.slice(best.start, best.end + 1).join("\n").trim();
}

function extractClaimAnchors(value = "") {
  const normalized = String(value || "").normalize("NFKC");
  const anchors = new Map();
  for (const token of normalized.match(/\d+(?:\.\d+)?(?:%|x|亿|万|千|十亿元|亿元)?|[A-Za-z][A-Za-z0-9._-]{1,}/gu) || []) {
    const key = token.toLowerCase();
    anchors.set(key, Math.max(anchors.get(key) || 0, /^\d/u.test(token) ? 4 : 3));
  }
  for (const run of normalized.match(/[\p{Script=Han}]{4,}/gu) || []) {
    const size = Math.min(6, run.length);
    for (let index = 0; index <= run.length - size; index += 1) {
      const token = run.slice(index, index + size);
      anchors.set(token, Math.max(anchors.get(token) || 0, 1));
    }
  }
  return Array.from(anchors, ([token, weight]) => ({ token, weight }));
}

function scoreLine(line = "", anchors = []) {
  const normalized = String(line || "").normalize("NFKC").toLowerCase();
  return anchors.reduce((score, anchor) => score + (normalized.includes(anchor.token) ? anchor.weight : 0), 0);
}

function hasNoCorrection(value = "") {
  const correction = singleLine(value).replace(/[。.!！]/gu, "");
  return ["无需修正", "无需修改", "保持现状", "无需修正，保持现状"].includes(correction);
}

function normalizeGroundingText(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/gu, "").trim();
}

module.exports = {
  extractClaimAnchors,
  groundFactAuditEvidence,
  groundFactAuditFinding,
  hasNoCorrection,
  normalizeGroundingText,
  scoreLine,
  selectGroundedReportWindow
};
