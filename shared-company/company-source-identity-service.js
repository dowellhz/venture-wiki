"use strict";

const { normalizeOfficialDomain } = require("./company-identity-profile.js");

const SOURCE_IDENTITY_SCHEMA_VERSION = 1;
const ACCEPTANCE_CONFIDENCE = 0.7;
const REJECTION_CONFIDENCE = 0.8;
const DEFAULT_MIN_READABLE_BODY_LENGTH = 20;
const SOURCE_EVIDENCE_STATES = Object.freeze({
  ACCEPTED: "accepted_evidence",
  UNREADABLE: "withheld_unreadable",
  AMBIGUOUS: "withheld_ambiguous",
  MISMATCH: "rejected_entity_mismatch"
});

function evaluateCompanySourceIdentity({
  identity = {},
  source = {},
  assessment = null,
  minReadableBodyLength = DEFAULT_MIN_READABLE_BODY_LENGTH,
  requireReadableBody = false,
  requireBodyEvidenceQuote = false
} = {}) {
  const sourceUrl = cleanText(source.url || source.sourceUrl);
  const sourceDomain = normalizeOfficialDomain(sourceUrl);
  const targetDomain = normalizeOfficialDomain(identity.domain || identity.website);
  const normalizedAssessment = normalizeSourceIdentityAssessment(assessment);
  const sourceBody = readSourceBody(source);

  if (requireReadableBody && sourceBody.length < normalizeMinimumBodyLength(minReadableBodyLength)) {
    return buildDecision("unknown", {
      confidence: 0,
      evidenceState: SOURCE_EVIDENCE_STATES.UNREADABLE,
      reasonCode: "unreadable_source_body",
      reason: "来源没有达到证据阈值的可读正文，仅作为检索线索保留。",
      source
    });
  }

  if (normalizedAssessment.sameEntity === false && normalizedAssessment.confidence >= REJECTION_CONFIDENCE) {
    return buildDecision("rejected", {
      confidence: normalizedAssessment.confidence,
      evidenceState: SOURCE_EVIDENCE_STATES.MISMATCH,
      reasonCode: "explicit_entity_mismatch",
      reason: normalizedAssessment.reason || "结构化语义审校确认该来源属于其他实体。",
      matchedEntity: normalizedAssessment.matchedEntity,
      source,
      evidenceUrls: normalizedAssessment.evidenceUrls
    });
  }
  if (targetDomain && sourceDomain && targetDomain === sourceDomain) {
    return buildDecision("accepted", {
      confidence: 1,
      evidenceState: SOURCE_EVIDENCE_STATES.ACCEPTED,
      reasonCode: "official_domain_match",
      reason: "来源域名与目标公司的官方域名一致。",
      source,
      evidenceUrls: [sourceUrl]
    });
  }
  if (normalizedAssessment.sameEntity === true && normalizedAssessment.confidence >= ACCEPTANCE_CONFIDENCE) {
    if (requireBodyEvidenceQuote && !assessmentHasBodyEvidence(normalizedAssessment, sourceBody)) {
      return buildDecision("unknown", {
        confidence: normalizedAssessment.confidence,
        evidenceState: SOURCE_EVIDENCE_STATES.AMBIGUOUS,
        reasonCode: "missing_body_identity_basis",
        reason: "语义审校未提供可在当前网页正文中定位的主体依据。",
        matchedEntity: normalizedAssessment.matchedEntity,
        source
      });
    }
    return buildDecision("accepted", {
      confidence: normalizedAssessment.confidence,
      evidenceState: SOURCE_EVIDENCE_STATES.ACCEPTED,
      reasonCode: "semantic_entity_match",
      reason: normalizedAssessment.reason || "结构化语义审校确认该来源属于目标实体。",
      matchedEntity: normalizedAssessment.matchedEntity,
      source,
      evidenceUrls: normalizedAssessment.evidenceUrls
    });
  }
  return buildDecision("unknown", {
    confidence: normalizedAssessment.confidence,
    evidenceState: SOURCE_EVIDENCE_STATES.AMBIGUOUS,
    reasonCode: normalizedAssessment.reasonCode || "insufficient_identity_evidence",
    reason: normalizedAssessment.reason || "缺少足以确认或排除来源主体的强证据，保留来源待后续核验。",
    matchedEntity: normalizedAssessment.matchedEntity,
    source,
    evidenceUrls: normalizedAssessment.evidenceUrls
  });
}

function filterCompanySourcePages({
  identity = {},
  pages = [],
  assessments = [],
  minReadableBodyLength = DEFAULT_MIN_READABLE_BODY_LENGTH,
  requireReadableBody = false,
  requireBodyEvidenceQuote = false
} = {}) {
  const assessmentByIndex = new Map((Array.isArray(assessments) ? assessments : [])
    .map((item) => [Number(item?.index), item])
    .filter(([index]) => Number.isInteger(index)));
  const acceptedPages = [];
  const sourceIdentityDecisions = [];
  const rejectedSourceAttempts = [];
  const withheldSourceAttempts = [];
  for (const [index, page] of (Array.isArray(pages) ? pages : []).entries()) {
    const decision = evaluateCompanySourceIdentity({
      identity,
      source: page,
      assessment: assessmentByIndex.get(index) || page?.sourceIdentityAssessment || page?.identityAssessment,
      minReadableBodyLength,
      requireReadableBody,
      requireBodyEvidenceQuote
    });
    const decoratedPage = {
      ...page,
      entityRelevant: decision.decision === "accepted"
        ? true
        : (decision.decision === "rejected" ? false : null),
      entityRelevance: decision
    };
    sourceIdentityDecisions.push({ index, ...decision });
    if (decision.decision === "rejected") {
      rejectedSourceAttempts.push(toRejectedSourceAttempt(decision));
    } else if (decision.decision === "accepted") {
      acceptedPages.push(decoratedPage);
    } else {
      withheldSourceAttempts.push(toWithheldSourceAttempt(decision));
    }
  }
  return {
    pages: acceptedPages,
    sourceIdentityDecisions,
    rejectedSourceAttempts,
    withheldSourceAttempts
  };
}

function normalizeSourceIdentityAssessment(value = null) {
  if (!value || typeof value !== "object") {
    return {
      sameEntity: null,
      confidence: 0,
      reason: "",
      reasonCode: "",
      matchedEntity: "",
      evidenceUrls: []
    };
  }
  const sameEntity = typeof value.sameEntity === "boolean"
    ? value.sameEntity
    : (typeof value.relevant === "boolean" ? value.relevant : null);
  return {
    sameEntity,
    confidence: clampConfidence(value.confidence),
    reason: cleanText(value.reason),
    reasonCode: cleanText(value.reasonCode),
    matchedEntity: cleanText(value.matchedEntity),
    evidenceQuote: cleanText(value.evidenceQuote || value.evidence_quote),
    evidenceUrls: uniqueStrings(value.evidenceUrls || value.sourceUrls)
  };
}

function buildDecision(decision, detail = {}) {
  return {
    schemaVersion: SOURCE_IDENTITY_SCHEMA_VERSION,
    decision,
    evidenceState: cleanText(detail.evidenceState) || (
      decision === "accepted"
        ? SOURCE_EVIDENCE_STATES.ACCEPTED
        : (decision === "rejected" ? SOURCE_EVIDENCE_STATES.MISMATCH : SOURCE_EVIDENCE_STATES.AMBIGUOUS)
    ),
    blocking: false,
    confidence: clampConfidence(detail.confidence),
    reasonCode: cleanText(detail.reasonCode),
    reason: cleanText(detail.reason),
    matchedEntity: cleanText(detail.matchedEntity),
    sourceUrl: cleanText(detail.source?.url || detail.source?.sourceUrl),
    sourceTitle: cleanText(detail.source?.title || detail.source?.sourceTitle),
    evidenceUrls: uniqueStrings(detail.evidenceUrls)
  };
}

function toRejectedSourceAttempt(decision = {}) {
  return {
    schemaVersion: SOURCE_IDENTITY_SCHEMA_VERSION,
    sourceUrl: cleanText(decision.sourceUrl),
    sourceTitle: cleanText(decision.sourceTitle),
    decision: "rejected",
    evidenceState: cleanText(decision.evidenceState) || SOURCE_EVIDENCE_STATES.MISMATCH,
    blocking: false,
    confidence: clampConfidence(decision.confidence),
    reasonCode: cleanText(decision.reasonCode),
    reason: cleanText(decision.reason),
    matchedEntity: cleanText(decision.matchedEntity),
    evidenceUrls: uniqueStrings(decision.evidenceUrls)
  };
}

function toWithheldSourceAttempt(decision = {}) {
  return {
    schemaVersion: SOURCE_IDENTITY_SCHEMA_VERSION,
    sourceUrl: cleanText(decision.sourceUrl),
    sourceTitle: cleanText(decision.sourceTitle),
    decision: "unknown",
    evidenceState: cleanText(decision.evidenceState) || SOURCE_EVIDENCE_STATES.AMBIGUOUS,
    blocking: false,
    confidence: clampConfidence(decision.confidence),
    reasonCode: cleanText(decision.reasonCode) || "insufficient_identity_evidence",
    reason: cleanText(decision.reason) || "来源主体未能可靠确认，已从内容生成和证据计算中隔离。",
    matchedEntity: cleanText(decision.matchedEntity),
    evidenceUrls: uniqueStrings(decision.evidenceUrls)
  };
}

function readSourceBody(source = {}) {
  return String(
    source.rawText
    || source.rawMarkdown
    || source.text
    || source.markdown
    || ""
  ).replace(/\s+/g, " ").trim();
}

function assessmentHasBodyEvidence(assessment = {}, sourceBody = "") {
  const quote = cleanText(assessment.evidenceQuote);
  if (!quote) return false;
  const comparableBody = normalizeComparableText(sourceBody);
  const comparableQuote = normalizeComparableText(quote);
  return comparableQuote.length >= 8 && comparableBody.includes(comparableQuote);
}

function normalizeComparableText(value = "") {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

function normalizeMinimumBodyLength(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MIN_READABLE_BODY_LENGTH;
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return Array.from(new Set(list.map(cleanText).filter(Boolean)));
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  ACCEPTANCE_CONFIDENCE,
  DEFAULT_MIN_READABLE_BODY_LENGTH,
  REJECTION_CONFIDENCE,
  SOURCE_EVIDENCE_STATES,
  SOURCE_IDENTITY_SCHEMA_VERSION,
  assessmentHasBodyEvidence,
  evaluateCompanySourceIdentity,
  filterCompanySourcePages,
  normalizeSourceIdentityAssessment,
  readSourceBody,
  toRejectedSourceAttempt,
  toWithheldSourceAttempt
};
