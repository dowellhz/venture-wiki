"use strict";

const CITATION_PROVENANCE_INTENT = "citation_provenance";
const PROVENANCE_STATUS = Object.freeze({
  SUPPORTED: "supported",
  UNVERIFIED: "unverified",
  CONFLICTING: "conflicting"
});

function requiresExternalEvidence(strategy = {}) {
  return strategy.requiresExternalEvidence === true
    || (strategy.intents || []).includes(CITATION_PROVENANCE_INTENT);
}

function isGeneratedResearchSource(source = {}) {
  const text = [
    source.type,
    source.sourceType,
    source.channel,
    source.path,
    source.originalPath
  ].filter(Boolean).join(" ");
  return /Open Deep Research|行业 Deep Research|open-deep-research:/i.test(text);
}

function isExternalEvidenceContext(context = {}) {
  if (context.externalEvidence === false) return false;
  if (context.externalEvidence === true) return hasEvidenceLocator(context);
  if (String(context.sourceType || "") === "wiki") return false;
  return hasEvidenceLocator(context);
}

function hasEvidenceLocator(context = {}) {
  return Boolean(
    String(context.sourceId || "").trim()
    && (
      firstHttpUrl(context)
      || String(context.markdownPath || "").trim()
      || ["uploaded", "archive", "vector"].includes(String(context.sourceType || ""))
    )
  );
}

function selectExternalEvidenceContexts(contexts = []) {
  return (contexts || []).filter(isExternalEvidenceContext);
}

function buildCitationProvenanceQuery(question, conversationHistory = []) {
  const current = String(question || "").trim();
  const history = (Array.isArray(conversationHistory) ? conversationHistory : [])
    .slice(-4)
    .map((item) => String(item?.text || item?.content || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return Array.from(new Set([...history, current])).join(" ");
}

function hasNumericEvidenceCoverage(targetText, contexts = []) {
  const tokens = extractNumericClaimTokens(targetText);
  if (!tokens.length) return true;
  const evidenceText = normalizeComparableText((contexts || []).map((item) => item.text || "").join("\n"));
  return tokens.every((token) => evidenceText.includes(normalizeComparableText(token)));
}

function extractNumericClaimTokens(value) {
  const text = String(value || "");
  const tokens = [];
  const patterns = [
    /\d+(?:\.\d+)?\s*(?:-|–|—|~|至|到)\s*\d+(?:\.\d+)?\s*%/g,
    /\d+(?:\.\d+)?\s*%/g
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) tokens.push(match[0]);
  }
  return Array.from(new Set(tokens.map(normalizeComparableText).filter(Boolean)));
}

function normalizeComparableText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[–—~至到]/g, "-")
    .replace(/\s+/g, "")
    .replace(/(\d+(?:\.\d+)?)%-(\d+(?:\.\d+)?)%/g, "$1-$2%")
    .trim();
}

function normalizeProvenanceStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === PROVENANCE_STATUS.SUPPORTED) return status;
  if (status === PROVENANCE_STATUS.CONFLICTING) return status;
  return PROVENANCE_STATUS.UNVERIFIED;
}

function buildUnverifiedProvenanceResult(options = {}) {
  const status = normalizeProvenanceStatus(options.status);
  const answer = status === PROVENANCE_STATUS.CONFLICTING
    ? "当前条目关联的外部材料对该结论存在冲突，暂时无法确认唯一、可靠的引用来源，需进一步核验。"
    : "当前条目关联的外部材料中，没有找到能直接核验该结论的出处。报告正文不能作为自身结论的外部证据，建议将该结论标记为待核验并补充来源。";
  return {
    ok: true,
    engine: options.engine || "citation-provenance",
    answer,
    citations: [],
    provenanceStatus: status
  };
}

function firstHttpUrl(context = {}) {
  return [context.url, context.sourceUrl, context.href, context.link]
    .map((value) => String(value || "").trim())
    .find((value) => /^https?:\/\//i.test(value)) || "";
}

module.exports = {
  CITATION_PROVENANCE_INTENT,
  PROVENANCE_STATUS,
  buildCitationProvenanceQuery,
  buildUnverifiedProvenanceResult,
  extractNumericClaimTokens,
  hasNumericEvidenceCoverage,
  isExternalEvidenceContext,
  isGeneratedResearchSource,
  normalizeProvenanceStatus,
  requiresExternalEvidence,
  selectExternalEvidenceContexts
};
