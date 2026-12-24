"use strict";

const { radarCandidateIdentityKey } = require("./state.js");
const { cleanCell, normalizeCompanyName } = require("./auto-ingest-text-utils.js");
const {
  applyVerifiedCanonicalName,
  hasVerifiedCanonicalName
} = require("./candidate-canonical-name.js");

function mergeCandidates(next, previous, maxCandidates) {
  const previousByKey = new Map((previous || []).map(applyVerifiedCanonicalName).map((item) => [mergeIdentityKey(item), item]));
  const merged = dedupeCandidates([...next, ...previous], mergeIdentityKey)
    .map((item) => mergeCandidateWithPrevious(item, previousByKey.get(mergeIdentityKey(item))));
  return applyCandidateLimits(merged, maxCandidates);
}

function mergeCandidateWithPrevious(item, old) {
  if (!old) return item;
  const semanticNormalization = preferredSemanticNormalization(old, item);
  const preserveSemanticFields = semanticNormalization === old.semanticNormalization;
  const preserveName = shouldPreservePreviousName(old);
  return {
    ...item,
    id: firstTruthy(old.id, item.id),
    ...(old.storageKey ? { storageKey: old.storageKey } : {}),
    companyName: preserveName
      ? firstTruthy(old.companyName, item.companyName)
      : firstTruthy(item.companyName, old.companyName),
    rawCompanyName: preserveName
      ? firstTruthy(old.rawCompanyName, old.companyName, item.rawCompanyName, item.companyName)
      : firstTruthy(item.rawCompanyName, item.companyName, old.rawCompanyName, old.companyName),
    originalCompanyName: preservedOriginalCompanyName(old, item),
    investors: preserveSemanticFields ? firstTruthy(old.investors) : firstTruthy(item.investors, old.investors),
    industry: preserveSemanticFields ? firstTruthy(old.industry) : firstTruthy(item.industry, old.industry),
    semanticNormalization,
    entityRouting: preserveSemanticFields
      ? firstTruthyOrNull(old.entityRouting, item.entityRouting)
      : firstTruthyOrNull(item.entityRouting, old.entityRouting),
    workflow: preferredWorkflow(old.workflow, item.workflow),
    workflowWork: firstTruthy(old.workflowWork, item.workflowWork),
    sourceUrl: preferredEvidenceValue(old, item, "sourceUrl"),
    sourceTitle: preferredEvidenceValue(old, item, "sourceTitle"),
    sourceText: preferredEvidenceText(old, item),
    sourceTextRef: firstTruthy(old.sourceTextRef, item.sourceTextRef),
    sourceTextTruncated: old.sourceTextRef ? old.sourceTextTruncated : item.sourceTextTruncated,
    sourceEvidenceHydrationStatus: firstTruthy(old.sourceEvidenceHydrationStatus, item.sourceEvidenceHydrationStatus),
    sourceEvidenceHydrationAttempts: firstTruthy(old.sourceEvidenceHydrationAttempts, item.sourceEvidenceHydrationAttempts, 0),
    sourceEvidenceHydratedAt: firstTruthy(old.sourceEvidenceHydratedAt, item.sourceEvidenceHydratedAt),
    sourceEvidenceHydrationError: firstTruthy(old.sourceEvidenceHydrationError, item.sourceEvidenceHydrationError),
    sourceEvidenceHydrationNextRetryAt: firstTruthy(old.sourceEvidenceHydrationNextRetryAt, item.sourceEvidenceHydrationNextRetryAt),
    autoIngestStatus: firstTruthy(old.autoIngestStatus, item.autoIngestStatus),
    autoIngestAt: firstTruthy(old.autoIngestAt, item.autoIngestAt),
    autoIngestEntryId: firstTruthy(old.autoIngestEntryId, item.autoIngestEntryId),
    autoIngestJobId: firstTruthy(old.autoIngestJobId, item.autoIngestJobId),
    autoIngestTaskId: firstTruthy(old.autoIngestTaskId, item.autoIngestTaskId),
    autoIngestBudgetWait: firstTruthyOrNull(old.autoIngestBudgetWait, item.autoIngestBudgetWait),
    autoIngestBudgetRecovery: firstTruthyOrNull(old.autoIngestBudgetRecovery, item.autoIngestBudgetRecovery),
    autoIngestAttemptBudget: firstTruthyOrNull(old.autoIngestAttemptBudget, item.autoIngestAttemptBudget),
    autoIngestDraftId: firstTruthy(old.autoIngestDraftId, item.autoIngestDraftId),
    autoIngestError: firstTruthy(old.autoIngestError, item.autoIngestError),
    autoIngestAttempts: firstTruthy(old.autoIngestAttempts, item.autoIngestAttempts, 0),
    autoIngestNextRetryAt: firstTruthy(old.autoIngestNextRetryAt, item.autoIngestNextRetryAt),
    autoIngestDisposition: firstTruthy(old.autoIngestDisposition, item.autoIngestDisposition),
    autoIngestFailureCategory: firstTruthy(old.autoIngestFailureCategory, item.autoIngestFailureCategory),
    autoIngestReviewRecovery: firstTruthyOrNull(old.autoIngestReviewRecovery, item.autoIngestReviewRecovery),
    candidateNameCorrection: firstTruthyOrNull(old.candidateNameCorrection, item.candidateNameCorrection),
    feishuNotifiedAt: firstTruthy(old.feishuNotifiedAt, item.feishuNotifiedAt),
    feishuNotifyResult: firstTruthyOrNull(old.feishuNotifyResult, item.feishuNotifyResult)
  };
}

function firstTruthy(...values) {
  const value = values.find(Boolean);
  return value === undefined ? values.at(-1) ?? "" : value;
}

function firstTruthyOrNull(...values) {
  return values.find(Boolean) || null;
}

function shouldPreservePreviousName(candidate = {}) {
  return candidate.autoIngestDisposition === "final"
    || candidate.semanticNormalization?.status === "confirmed"
    || hasVerifiedCanonicalName(candidate);
}

function preferredSemanticNormalization(old = {}, incoming = {}) {
  const left = old.semanticNormalization || null;
  const right = incoming.semanticNormalization || null;
  if (!left) return right;
  if (!right) return left;
  const rank = { confirmed: 5, rejected: 5, warning: 3, pending: 2 };
  const leftRank = rank[left.status] || 0;
  const rightRank = rank[right.status] || 0;
  if (leftRank !== rightRank) return leftRank > rightRank ? left : right;
  return Number(left.attempts || 0) >= Number(right.attempts || 0) ? left : right;
}

function preferredWorkflow(old, incoming) {
  if (!old) return incoming;
  if (!incoming) return old;
  const rank = { published: 10, archived: 9, failed: 8, blocked: 5, pending: 1 };
  const oldRank = rank[old.outcome] || 0;
  const incomingRank = rank[incoming.outcome] || 0;
  return oldRank >= incomingRank ? old : incoming;
}

function preferredEvidenceValue(old, incoming, field) {
  if (old.sourceEvidenceHydrationStatus === "succeeded") return old[field] || incoming[field] || "";
  return incoming[field] || old[field] || "";
}

function preferredEvidenceText(old, incoming) {
  if (old.sourceEvidenceHydrationStatus === "succeeded") return old.sourceText || incoming.sourceText || "";
  return String(incoming.sourceText || "").length >= String(old.sourceText || "").length
    ? incoming.sourceText || old.sourceText || ""
    : old.sourceText || incoming.sourceText || "";
}

function applyCandidateLimits(candidates, limits) {
  if (!limits || typeof limits !== "object") {
    return candidates.slice(0, Math.max(1, Number(limits) || 1));
  }
  const activeLimit = Math.max(1, Number(limits.activeLimit) || 1);
  const historyLimit = Math.max(0, Number(limits.historyLimit) || 0);
  const active = candidates.filter((candidate) => !isHistoricalCandidate(candidate));
  const history = candidates.filter(isHistoricalCandidate);
  return [...active.slice(0, activeLimit), ...history.slice(0, historyLimit)];
}

function isHistoricalCandidate(candidate = {}) {
  return ["published", "archived", "failed"].includes(candidate.workflow?.outcome)
    || candidate.autoIngestDisposition === "final"
    || candidate.autoIngestStatus === "succeeded"
    || candidate.autoIngestStatus === "suppressed";
}

function preservedOriginalCompanyName(old = {}, item = {}) {
  return cleanCell(old.originalCompanyName) || cleanCell(item.originalCompanyName);
}

function dedupeCandidates(items, getKey = candidateKey) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const key = getKey(item);
    if (!key.replace(/\|/g, "") || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeIdentityKey(item = {}) {
  return radarCandidateIdentityKey(applyVerifiedCanonicalName(item)) || candidateKey(item);
}

function candidateKey(item = {}) {
  return cleanCell(item.storageKey) || radarCandidateIdentityKey(item) || [
    normalizeCompanyName(item.companyName),
    cleanCell(item.financingDate),
    cleanCell(item.round),
    cleanCell(item.amount),
    cleanCell(item.sourceUrl)
  ].join("|");
}

module.exports = {
  candidateKey,
  dedupeCandidates,
  isHistoricalCandidate,
  mergeCandidates
};
