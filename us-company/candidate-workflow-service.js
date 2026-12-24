const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { US_COMPANY_SEARCH_STRATEGY_VERSION } = require("./search-query-builder.js");
const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const {
  US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
  hasPendingEvidenceRefresh,
  hasRetryableEvidenceHold,
  isCandidateEnrichmentOutdated,
  isEvidenceRetryBudgetExhausted,
  isRetryDue
} = require("./candidate-enrichment-lifecycle.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const { isCandidatePublishRetryDue } = require("./candidate-publish-lifecycle.js");
const {
  hasCandidateEntityIdentityConflict
} = require("./candidate-entity-identity-service.js");
const {
  isVerifiedInvalidSourceCorrection,
  shouldHoldForSourceCorrection
} = require("./source-correction-gate-service.js");
const { isSourceCorrectionOutdated } = require("./source-correction-evidence-revision.js");

function canAutoLinkCandidate(candidate = {}, threshold = 0.9) {
  if (isHighConfidenceChinaCompany(candidate)) return false;
  if (isCandidateEntityAutomationBlocked(candidate)) return false;
  if (candidate.status === "linked_existing" || candidate.publishedEntryId || candidate.publishedUsCompanyId) return false;
  if (!candidate.linkedEntryId || candidate.matchStatus !== "linked_existing_candidate") return false;
  return Number(candidate.matchConfidence || 0) >= threshold;
}

function canAutoPublishCandidate(candidate = {}, config = {}, nowMs = Date.now()) {
  if (isHighConfidenceChinaCompany(candidate)) return false;
  if (isCandidateEntityAutomationBlocked(candidate)) return false;
  if (candidate.status !== "auto_publish_ready") return false;
  if (shouldHoldForSourceCorrection(candidate, resolveCandidateDecision(candidate))) return false;
  if (candidate.linkedEntryId || candidate.status === "linked_existing" || candidate.publishedEntryId || candidate.publishedUsCompanyId) return false;
  if (String(candidate.ingestStatus || "") === "running") return false;
  if (candidate.ingestJobId && String(candidate.ingestStatus || "") !== "failed") return false;
  if (!isCandidatePublishRetryDue(candidate, config, nowMs)) return false;
  return true;
}

function canAutoUpdateExistingCompanyCandidate(candidate = {}, threshold = 0.9) {
  if (isHighConfidenceChinaCompany(candidate)) return false;
  if (isCandidateEntityAutomationBlocked(candidate)) return false;
  if (candidate.status !== "auto_publish_ready") return false;
  if (!candidate.linkedEntryId || candidate.matchStatus !== "linked_existing_candidate") return false;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId) return false;
  return Number(candidate.matchConfidence || 0) >= threshold;
}

function shouldProcessExistingCandidatesAfterConfigChange(config = {}) {
  return config.enabled === "1" && (
    config.autoEnrichEnabled === "1"
    || config.autoPublishEnabled === "1"
    || config.autoLinkEnabled === "1"
  );
}

function shouldEnrichCandidate(candidate = {}, config = {}, nowMs = Date.now()) {
  if (isCandidateEntityAutomationBlocked(candidate)) return false;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.linkedEntryId || candidate.ingestJobId) return false;
  if (/^archived/.test(String(candidate.status || ""))) return false;
  const status = String(candidate.status || "");
  const wait = candidate.enrichmentServiceWait;
  if (wait?.exhausted || Date.parse(wait?.nextRetryAt) > nowMs) return false;
  if (status === "evidence_pending") {
    if (hasPendingEvidenceRefresh(candidate)) return true;
    if (isEvidenceRetryBudgetExhausted(candidate, config)) return false;
    if (isSourceCorrectionOutdated(candidate)) return true;
    if (!isEvidenceRetryDue(candidate, nowMs)) return false;
    return true;
  }
  const maxAttempts = Math.max(1, Number(config.maxEnrichmentAttempts || 2));
  const attempts = Number(candidate.enrichmentAttempts || 0);
  if (attempts >= maxAttempts) return false;
  if (candidate.enrichmentStatus === "failed") return isRetryDue(candidate, nowMs);
  if (["discovered", "discovered_weak", "low_confidence", "enrichment_pending"].includes(status)) return isRetryDue(candidate, nowMs);
  if (["enriched", "low_confidence"].includes(status)
    && candidate.searchStrategyVersion
    && candidate.searchStrategyVersion !== US_COMPANY_SEARCH_STRATEGY_VERSION) return true;
  if (status !== "enriched") return false;
  if (isCandidateEnrichmentOutdated(candidate)) return true;
  if (needsSourceCorrection(candidate)) return true;
  if (hasRetryableEvidenceHold(candidate)
    && !hasExhaustedSourceGateRetries(candidate)) return true;
  if (candidate.enrichmentStatus === "succeeded"
    && candidate.searchStrategyVersion === US_COMPANY_SEARCH_STRATEGY_VERSION
    && candidate.aiNormalization
    && !hasSourceGateHold(candidate)) return false;
  if (needsRoundSupplementQueryRefresh(candidate)) return true;
  if (hasSourceGateHold(candidate) && Number(candidate.sourceGateRetryCount || 0) < 2) return true;
  if (candidate.aiNormalization) return false;
  if (candidate.enrichmentStatus === "succeeded") return false;
  return true;
}

function isCandidateEntityAutomationBlocked(candidate = {}) {
  return candidate.status === "entity_review_required"
    || candidate.entityReviewStatus === "required"
    || candidate.automationBlocked === true
    || hasCandidateEntityIdentityConflict(candidate);
}

function needsRoundSupplementQueryRefresh(candidate = {}) {
  const queries = Array.isArray(candidate.enrichmentQueries) ? candidate.enrichmentQueries : [];
  if (queries.some((query) => String(query?.key || "").startsWith("round_supplement_"))) return false;
  const text = [
    candidate.fundingRound,
    candidate.fundingAmount,
    candidate.investors,
    candidate.sourceTitle,
    candidate.sourceExcerpt,
    candidate.sourceSummary,
    ...(Array.isArray(candidate.fundingEvents) ? candidate.fundingEvents.map((event) => [
      event?.round,
      event?.amount,
      event?.investors,
      event?.valuation
    ].filter(Boolean).join(" ")) : [])
  ].filter(Boolean).join(" ");
  return /\bseries\s+[b-j]\b|[b-j]轮|\bfunding\b|\braised\b|\braises\b|\blands\b|\bsecures\b|\binvestors?\b|融资|投资方/i.test(text);
}

function hasSourceGateHold(candidate = {}) {
  const decisions = Array.isArray(candidate.decisions) ? candidate.decisions : [];
  return decisions.some((decision) => decision
    && decision.action === "hold"
    && Array.isArray(decision.missing)
    && decision.missing.some((item) => /独立来源/.test(String(item || ""))));
}

function hasExhaustedSourceGateRetries(candidate = {}) {
  return hasSourceGateHold(candidate) && Number(candidate.sourceGateRetryCount || 0) >= 2;
}

function shouldAutoArchiveRejectedCandidate(candidate = {}) {
  if (/^archived/.test(String(candidate.status || ""))) return false;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.linkedEntryId || candidate.ingestJobId) return false;
  if (isHighConfidenceChinaCompany(candidate)) return true;
  return isVerifiedInvalidSourceCorrection(candidate.sourceCorrection);
}

function shouldArchiveExpiredEvidenceCandidate(candidate, config, nowMs) {
  return evidenceArchiveDueAt(candidate, config) <= nowMs;
}

function evidenceArchiveDueAt(candidate, config) {
  if (config.autoArchiveInsufficientEvidenceEnabled !== "1" || candidate.status !== "evidence_pending"
    || !candidate.evidenceRetryExhaustedAt || candidate.evidenceNextRetryAt || hasPendingEvidenceRefresh(candidate)
    || candidate.enrichmentStatus === "running" || ["queued", "running"].includes(candidate.ingestStatus)
    || candidate.ingestJobId || candidate.linkedEntryId || candidate.publishedEntryId || candidate.publishedUsCompanyId
    || isCandidateEntityAutomationBlocked(candidate)
    || ["ambiguous_identity", "entity_mismatch", "wrong_event"].includes(candidate.sourceCorrection?.diagnosis)) return NaN;
  const firstSeen = Date.parse(candidate.firstSeenAt || candidate.discoveredAt || "");
  const exhaustedAt = Date.parse(candidate.evidenceRetryExhaustedAt);
  const lookbackMs = Number(config.lookbackDays) * 86400000;
  const retentionMs = Number(config.lowConfidenceRetentionDays) * 86400000;
  return lookbackMs > 0 ? Math.max(firstSeen + lookbackMs + 1, exhaustedAt + retentionMs) : NaN;
}

function buildAutoArchiveReason(candidate = {}) {
  if (isHighConfidenceChinaCompany(candidate)) return "高置信度确认为中国公司，按 US 公司库边界自动归档";
  if (String(candidate.enrichmentStatus || "") === "failed") return `自动抓取失败：${candidate.enrichmentError || "未取得可用来源"}`;
  const currentDecision = resolveCandidateDecision(candidate);
  const missing = Array.isArray(currentDecision?.missing) ? currentDecision.missing.filter(Boolean) : [];
  if (missing.length) return `未通过自动入库门禁：${missing.slice(0, 4).join("、")}`;
  return "自动处理后可信度不足，已忽略";
}

function isStaleLowConfidenceCandidate(candidate = {}, cutoffMs = 0) {
  if (!["discovered", "discovered_weak", "enrichment_pending", "low_confidence", "failed"].includes(String(candidate.status || ""))) return false;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.linkedEntryId || candidate.ingestJobId) return false;
  const timestamp = Date.parse(candidate.firstSeenAt || candidate.discoveredAt || candidate.updatedAt || "");
  return Number.isFinite(timestamp) && timestamp < cutoffMs;
}

function isEvidenceRetryDue(candidate = {}, nowMs = Date.now()) {
  if (Number(candidate.evidenceRetryPolicyVersion || 0) < US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION) return true;
  const retryAt = Date.parse(candidate.evidenceNextRetryAt || "");
  return !Number.isFinite(retryAt) || retryAt <= nowMs;
}

function needsSourceCorrection(candidate = {}) {
  if (!/^(?:not_target_company|identity_mismatch|not_operating_company|non_company)$/i.test(String(candidate.failureCategory || ""))) {
    return false;
  }
  return !["archive_invalid", "ready_for_gate", "historical_verified"].includes(
    String(candidate.sourceCorrection?.terminalAction || "")
  );
}

function isGeneratedUsCompany(candidate = {}) {
  if (/^archived/.test(String(candidate.status || ""))) return false;
  return Boolean(
    candidate.publishedEntryId
    || candidate.publishedUsCompanyId
    || (candidate.linkedEntryId && (
      candidate.status === "linked_existing"
      || candidate.matchStatus === "linked_existing"
    ))
  );
}

function buildPublishedCandidatePatch(entry = {}, candidate = {}, patch = {}) {
  const isNativeUsCompany = entry.usCompanyNative || entry.usCompanyStorageVersion >= 2 || entry.type === "US公司";
  return {
    status: "published_new",
    enrichmentStatus: "succeeded",
    enrichmentError: "",
    enrichmentStartedAt: "",
    enrichmentRunId: "",
    enrichmentNextRetryAt: "",
    ingestStatus: "completed",
    ingestError: "",
    verificationIssues: Array.isArray(candidate.verificationIssues)
      ? Array.from(new Set(candidate.verificationIssues.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 20)
      : [],
    publishedEntryId: isNativeUsCompany ? "" : entry.id,
    publishedUsCompanyId: isNativeUsCompany ? entry.id : entry.publishedUsCompanyId || "",
    publishedEntryTitle: entry.title || candidate.nameEn || candidate.companyName || "",
    ...patch
  };
}

function directoryItemIdentityKey(item = {}) {
  const name = normalizeUsCompanyLookupName(item.nameEn || item.companyName || item.publishedEntryTitle || item.linkedEntryTitle || "");
  if (name) return `name:${name}`;
  return item.publishedEntryId || item.publishedUsCompanyId || item.linkedEntryId || item.id || "";
}

module.exports = {
  buildAutoArchiveReason,
  buildPublishedCandidatePatch,
  canAutoLinkCandidate,
  canAutoPublishCandidate,
  canAutoUpdateExistingCompanyCandidate,
  directoryItemIdentityKey,
  isGeneratedUsCompany,
  isCandidateEntityAutomationBlocked,
  isStaleLowConfidenceCandidate,
  evidenceArchiveDueAt,
  shouldArchiveExpiredEvidenceCandidate,
  shouldAutoArchiveRejectedCandidate,
  shouldEnrichCandidate,
  shouldProcessExistingCandidatesAfterConfigChange
};
