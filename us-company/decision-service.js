const { evaluateBusinessPositioning } = require("./business-positioning-validator.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const {
  createDerivedArtifactDescriptor
} = require("../shared/derived-artifact-model.js");
const {
  hasExplicitTargetRejectionIssue
} = require("./target-operating-company-classification.js");
const {
  evaluateSourceCorrectionGate,
  hasCurrentStructuredIdentityConfirmation
} = require("./source-correction-gate-service.js");
const { isCumulativeFundingAmount } = require("../shared-company/funding/funding-amount-scope.js");

const HIGH_CONFIDENCE_SINGLE_FUNDING_FIELD_THRESHOLD = 0.9;
const CORE_FUNDING_FIELDS = ["fundingAmount", "fundingRound", "investors"];
const FUNDING_FIELDS = [...CORE_FUNDING_FIELDS, "fundingDate"];
const US_COMPANY_DECISION_POLICY_VERSION = 6;

function evaluateUsCompanyCandidate(candidate = {}, config = {}) {
  const effectiveCandidate = applyCandidateFundingSnapshot(candidate);
  if (isHighConfidenceChinaCompany(effectiveCandidate)) {
    const confidence = Number(effectiveCandidate.chinaCompanyConfidence || effectiveCandidate.aiNormalization?.chinaCompanyConfidence || 0);
    return {
      status: "enriched",
      decision: {
        action: "auto_archive_china_company",
        passed: false,
        missing: ["高置信度确认为中国公司，不进入 US 公司库"],
        confidence,
        policyVersion: US_COMPANY_DECISION_POLICY_VERSION,
        basisRevision: buildDecisionBasisRevision({
          chinaCompany: true,
          confidence
        }),
        evaluatedAt: new Date().toISOString()
      }
    };
  }
  const summary = effectiveCandidate.enrichmentSummary || {};
  const sourceCount = Number(summary.sourceCount || uniqueCount(effectiveCandidate.sourceUrls || [effectiveCandidate.sourceUrl]));
  const strongSources = Number(summary.strongSources || strongSourceCount(effectiveCandidate.sourceEvidence || []));
  const fundingSnapshot = resolveCandidateFundingSnapshot(effectiveCandidate);
  const fundingFields = FUNDING_FIELDS.filter((field) => hasFundingValue(field, fundingSnapshot[field])).length;
  const minConfidence = Number(config.autoPublishMinConfidence || 0.86);
  const minSources = Math.max(1, Number(config.minSources || 2));
  const minStrongSources = Math.max(0, Number(config.minStrongSources || 1));
  const confidence = Number(effectiveCandidate.confidence || 0);
  const sourceBackedFundingFields = fundingSnapshot.sourceBackedFundingFields;
  const highConfidenceSingleFundingField = confidence >= HIGH_CONFIDENCE_SINGLE_FUNDING_FIELD_THRESHOLD
    && sourceBackedFundingFields.length >= 1;
  const fundingGatePassed = fundingFields >= 2 || highConfidenceSingleFundingField;
  const positioningDecision = evaluateBusinessPositioning(effectiveCandidate, config);
  const highConfidenceFundingSourceWaiver = highConfidenceSingleFundingField
    && sourceCount >= 1
    && strongSources >= Math.max(1, minStrongSources)
    && confidence >= minConfidence;
  const sourceGatePassed = sourceCount >= minSources || highConfidenceFundingSourceWaiver;
  const missing = [];
  const identityRejected = hasExplicitIdentityRejection(effectiveCandidate);
  if (!effectiveCandidate.nameEn && !effectiveCandidate.companyName) missing.push("英文公司名");
  if (identityRejected) missing.push("AI 判断非目标公司或实体不匹配");
  if (!sourceGatePassed) missing.push(`至少 ${minSources} 个独立来源`);
  if (strongSources < minStrongSources) missing.push(`至少 ${minStrongSources} 个强来源`);
  if (!fundingGatePassed) missing.push("至少 2 个融资字段，或置信度 ≥ 0.9 时至少 1 个有来源支持的核心融资字段");
  if (!positioningDecision.passed) missing.push(positioningDecision.reason);
  if (confidence < minConfidence) missing.push(`置信度 ${confidence} < ${minConfidence}`);
  const fundingGateMode = highConfidenceSingleFundingField ? "high_confidence_single_source_backed" : "standard";
  const sourceGateMode = sourceCount < minSources && sourceGatePassed
    ? "high_confidence_source_backed_funding"
    : "standard";
  const sourceCorrectionGate = evaluateSourceCorrectionGate(effectiveCandidate, {
    passed: missing.length === 0,
    sourceGateMode
  });
  if (!sourceCorrectionGate.passed) missing.push("来源纠错仍存在实体身份或融资事件歧义");
  const passed = missing.length === 0;
  const basisRevision = buildDecisionBasisRevision({
    candidateName: effectiveCandidate.nameEn || effectiveCandidate.companyName || "",
    confidence,
    sourceCount,
    strongSources,
    funding: FUNDING_FIELDS.reduce((result, field) => ({ ...result, [field]: fundingSnapshot[field] }), {}),
    sourceBackedFundingFields,
    positioningDecision,
    identityRejected,
    sourceCorrectionGate,
    config: {
      minConfidence,
      minSources,
      minStrongSources
    }
  });
  return {
    status: passed ? "auto_publish_ready" : failedDecisionStatus(effectiveCandidate.status),
    decision: {
      action: passed ? "auto_publish_ready" : "hold",
      passed,
      missing,
      confidence,
      sourceCount,
      strongSources,
      fundingFields,
      sourceBackedFundingFields,
      fundingGateMode,
      businessPositioning: positioningDecision,
      sourceCorrectionGate,
      sourceGateWaived: sourceCount < minSources && sourceGatePassed,
      sourceGateMode,
      policyVersion: US_COMPANY_DECISION_POLICY_VERSION,
      basisRevision,
      evaluatedAt: new Date().toISOString()
    }
  };
}

function collectSourceBackedFundingFields(candidate = {}) {
  return resolveCandidateFundingSnapshot(candidate).sourceBackedFundingFields;
}

function resolveCandidateFundingSnapshot(candidate = {}) {
  const events = collectCandidateFundingEvents(candidate);
  const primaryEvent = events.find((event) => (
    isPublicUrl(event?.sourceUrl)
    && CORE_FUNDING_FIELDS.some((field) => hasFundingValue(field, readFundingEventField(event, field)))
  )) || {};
  const snapshot = {
    fundingAmount: preferFundingValue("fundingAmount", eventScopedValue(candidate, candidate.fundingAmount), primaryEvent.amount),
    fundingRound: preferFundingValue("fundingRound", eventScopedValue(candidate, candidate.fundingRound), primaryEvent.round),
    investors: preferFundingValue("investors", eventScopedValue(candidate, candidate.investors), primaryEvent.investors),
    fundingDate: preferFundingValue("fundingDate", eventScopedValue(candidate, candidate.fundingDate), primaryEvent.date),
    fundingEvents: events,
    primaryEventSourceUrl: isPublicUrl(primaryEvent.sourceUrl) ? primaryEvent.sourceUrl : ""
  };
  const evidence = Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : [];
  snapshot.sourceBackedFundingFields = CORE_FUNDING_FIELDS.filter((field) => {
    if (!hasFundingValue(field, snapshot[field])) return false;
    const evidenceBacked = evidence.some((item) => (
      item?.field === field
      && !item.blocked
      && fundingValuesMatch(field, item.value, snapshot[field])
      && isPublicUrl(item.sourceUrl)
    ));
    if (evidenceBacked) return true;
    return events.some((event) => (
      fundingValuesMatch(field, readFundingEventField(event, field), snapshot[field])
      && isPublicUrl(event?.sourceUrl)
    ));
  });
  return snapshot;
}

function applyCandidateFundingSnapshot(candidate = {}) {
  const snapshot = resolveCandidateFundingSnapshot(candidate);
  const patch = {};
  for (const field of FUNDING_FIELDS) {
    if (!hasFundingValue(field, candidate[field]) && hasFundingValue(field, snapshot[field])) {
      patch[field] = snapshot[field];
    }
  }
  if ((!Array.isArray(candidate.fundingEvents) || !candidate.fundingEvents.length) && snapshot.fundingEvents.length) {
    patch.fundingEvents = snapshot.fundingEvents;
  }
  return Object.keys(patch).length ? { ...candidate, ...patch } : candidate;
}

function refreshUsCompanyCandidateDecision(candidate = {}, config = {}) {
  if (isTerminalCandidate(candidate)) return candidate;
  const currentDecision = resolveCandidateDecision(candidate);
  if (candidate.status === "auto_publish_ready" && currentDecision?.action !== "hold"
    && evaluateSourceCorrectionGate(candidate, currentDecision).passed) {
    return applyCandidateFundingSnapshot(candidate);
  }
  const effectiveCandidate = applyCandidateFundingSnapshot(candidate);
  const evaluation = evaluateUsCompanyCandidate(effectiveCandidate, config);
  const projectionChanged = effectiveCandidate !== candidate;
  if (!projectionChanged && candidate.status === evaluation.status
    && currentDecision?.basisRevision === evaluation.decision.basisRevision) return candidate;
  return {
    ...effectiveCandidate,
    status: evaluation.status,
    automationDecision: evaluation.decision,
    decisions: [evaluation.decision, ...(Array.isArray(candidate.decisions) ? candidate.decisions : [])].slice(0, 20),
    decisionRefreshedAt: evaluation.decision.evaluatedAt
  };
}

function collectCandidateFundingEvents(candidate = {}) {
  const direct = Array.isArray(candidate.fundingEvents)
    ? candidate.fundingEvents.filter((event) => event && !isCumulativeFundingAmount(event))
    : [];
  if (direct.length) return direct;
  return Array.isArray(candidate.aiNormalization?.fundingEvents)
    ? candidate.aiNormalization.fundingEvents.filter((event) => event && !isCumulativeFundingAmount(event))
    : [];
}

function eventScopedValue(candidate, value) {
  return isCumulativeFundingAmount(candidate) ? "" : value;
}

function preferFundingValue(field, direct, fallback) {
  if (hasFundingValue(field, direct)) return direct;
  return hasFundingValue(field, fallback) ? fallback : "";
}

function readFundingEventField(event = {}, field) {
  if (field === "fundingAmount") return event.amount || event.fundingAmount || "";
  if (field === "fundingRound") return event.round || event.stage || event.fundingRound || "";
  if (field === "fundingDate") return event.date || event.fundingDate || "";
  return event.investors || "";
}

function hasFundingValue(field, value) {
  const normalized = normalizeFundingValue(value);
  if (!normalized) return false;
  if (field === "fundingRound") {
    return !/^(?:series[_\s-]*unknown|unknown|undisclosed|funding round|n\/a|待披露|未披露)$/i.test(normalized);
  }
  return !/^(?:unknown|undisclosed|n\/a|待披露|未披露)$/i.test(normalized);
}

function fundingValuesMatch(field, left, right) {
  if (!hasFundingValue(field, left) || !hasFundingValue(field, right)) return false;
  return normalizeFundingValue(left) === normalizeFundingValue(right);
}

function normalizeFundingValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeFundingValue(item)).filter(Boolean).sort().join("|");
  }
  if (value && typeof value === "object") {
    return normalizeFundingValue(value.name || value.value || "");
  }
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function buildDecisionBasisRevision(dependencies = {}) {
  return createDerivedArtifactDescriptor({
    artifactType: "us-company-radar-decision",
    transformKey: "candidate-auto-publish",
    transformVersion: US_COMPANY_DECISION_POLICY_VERSION,
    dependencies
  }).revision;
}

function isTerminalCandidate(candidate = {}) {
  if (candidate.status === "entity_review_required" || candidate.entityReviewStatus === "required" || candidate.automationBlocked === true) return true;
  if (/published|linked|archived/i.test(String(candidate.status || ""))) return true;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.linkedEntryId) return true;
  return Boolean(candidate.ingestJobId && String(candidate.ingestStatus || "") !== "failed");
}

function isPublicUrl(value = "") {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function failedDecisionStatus(status = "") {
  const value = String(status || "").trim();
  if (/published|linked|archived/i.test(value)) return value;
  if (value === "auto_publish_ready" || value === "enriched") return "enriched";
  return value || "low_confidence";
}

function hasUsLocationSignal(candidate = {}) {
  const text = [
    candidate.country,
    candidate.state,
    candidate.city,
    candidate.headquartersText,
    candidate.descriptionEn,
    candidate.oneLinerEn,
    candidate.sourceTitle,
    candidate.sourceSummary
  ].filter(Boolean).join(" ");
  return /\b(United States|U\.S\.|USA|US|California|New York|Texas|Massachusetts|Washington|San Francisco|New York City|Boston|Seattle|Austin|Silicon Valley)\b/i.test(text);
}

function hasNonUsLocationSignal(candidate = {}) {
  if (candidate.nonUsSignalStrength === "strong") return true;
  if (candidate.nonUsSignalStrength === "weak" && hasUsLocationSignal(candidate)) return false;
  const text = [
    candidate.country,
    candidate.state,
    candidate.city,
    candidate.headquartersText,
    candidate.descriptionEn,
    candidate.oneLinerEn,
    candidate.sourceTitle,
    candidate.sourceSummary,
    candidate.sourceExcerpt
  ].filter(Boolean).join(" ");
  return /\b(Israeli|Israel|Tel Aviv|Chinese|China|Beijing|Shanghai|Shenzhen|London|United Kingdom|UK|Berlin|Germany|Paris|France|Singapore|India|Bengaluru|Toronto|Canada|Australia|New Zealand|European)\b/i.test(text);
}

function hasUsCompanyBusinessPositioning(candidate = {}) {
  return evaluateBusinessPositioning(candidate).passed;
}

function hasExplicitIdentityRejection(candidate = {}) {
  const aiNormalization = candidate.aiNormalization && typeof candidate.aiNormalization === "object" ? candidate.aiNormalization : {};
  if (hasCurrentStructuredIdentityConfirmation(candidate)) return false;
  if (/^(not_target_company|identity_mismatch|not_operating_company|non_company)$/i.test(String(candidate.failureCategory || ""))) return true;
  const text = [
    candidate.enrichmentError,
    ...(Array.isArray(candidate.verificationIssues) ? candidate.verificationIssues : []),
    ...(Array.isArray(aiNormalization.verificationIssues) ? aiNormalization.verificationIssues : [])
  ].filter(Boolean);
  return hasExplicitTargetRejectionIssue(text);
}

function uniqueCount(values = []) {
  return new Set(values.filter(Boolean)).size;
}

function strongSourceCount(evidence = []) {
  return new Set(evidence.filter((item) => item.sourceStrength === "strong").map((item) => item.sourceUrl).filter(Boolean)).size;
}

module.exports = {
  HIGH_CONFIDENCE_SINGLE_FUNDING_FIELD_THRESHOLD,
  US_COMPANY_DECISION_POLICY_VERSION,
  applyCandidateFundingSnapshot,
  collectSourceBackedFundingFields,
  evaluateUsCompanyCandidate,
  hasExplicitIdentityRejection,
  hasNonUsLocationSignal,
  hasUsLocationSignal,
  hasUsCompanyBusinessPositioning,
  refreshUsCompanyCandidateDecision,
  resolveCandidateFundingSnapshot
};
