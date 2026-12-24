const {
  extractCompanyNameFromFundingTitle,
  extractFundingAmount,
  extractFundingRound,
  extractInvestors,
  isExcludedFundingNews,
  looksLikeFundingItem,
  normalizeCompanyName,
  normalizeText
} = require("./candidate-funding-extraction.js");
const {
  normalizeCandidateDecisionState,
  reconcileCandidateWorkflowState,
  statusRank
} = require("./candidate-workflow-state-service.js");
const {
  candidateMergeKeys,
  findCandidateEntityIdentityConflict,
  haveCompatibleCandidateNames,
  haveDisjointCandidateEntityTargets,
  haveSameCandidateEntityTarget
} = require("./candidate-entity-identity-service.js");
const { createCandidateMatchIndex } = require("./candidate-match-index.js");
const { classifyUsCompanySource } = require("./source-classifier.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

function normalizeKeyPart(value) {
  return normalizeText(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizeFundingAmountKey(value) {
  const text = normalizeText(value).toLowerCase();
  if (!text) return "";
  const compact = text
    .replace(/\busd\b/g, "")
    .replace(/\bdollars?\b/g, "")
    .replace(/\bbillion\b/g, "b")
    .replace(/\bbn\b/g, "b")
    .replace(/\bmillion\b/g, "m")
    .replace(/\bmn\b/g, "m")
    .replace(/\bthousand\b/g, "k")
    .replace(/[^a-z0-9.]+/g, "");
  return compact.replace(/\.0+([mbk])$/i, "$1");
}

function candidateIdentityKey(candidate = {}) {
  const url = normalizeCandidateSourceUrl(candidate.sourceUrl);
  const name = normalizeKeyPart(candidate.nameEn || candidate.companyName);
  const amount = normalizeFundingAmountKey(candidate.fundingAmount || candidate.amount);
  const round = normalizeKeyPart(candidate.fundingRound || candidate.round);
  const date = normalizeKeyPart(candidate.fundingDate || candidate.sourcePublishedAt || candidate.discoveredAt);
  const companyFundingKey = [name, amount, round, date].filter(Boolean).join("|");
  if (name && (amount || round)) return `company-funding:${companyFundingKey}`;
  if (url) return `url:${url}`;
  return companyFundingKey;
}

function dedupeCandidates(candidates = []) {
  return mergeCandidates(candidates, [], Math.max(1, candidates.length));
}

function mergeCandidates(next = [], previous = [], maxCandidates = 100) {
  const mergedCandidates = [];
  const index = createCandidateMatchIndex(mergedCandidates, candidateMergeKeys);
  for (const candidate of [...previous, ...next]) {
    const key = candidateIdentityKey(candidate);
    if (!key) continue;
    const existingIndex = index.findIndex(candidate, canMergeCandidates);
    if (existingIndex < 0) {
      mergedCandidates.push(candidate);
      index.record(mergedCandidates.length - 1);
    } else {
      mergedCandidates[existingIndex] = mergeCandidate(mergedCandidates[existingIndex], candidate);
      index.record(existingIndex);
    }
  }
  return mergedCandidates
    .map(reconcileCandidateWorkflowState)
    .sort((a, b) => String(b.updatedAt || b.discoveredAt || "").localeCompare(String(a.updatedAt || a.discoveredAt || "")))
    .slice(0, Math.max(1, Number(maxCandidates) || 100));
}

function canMergeCandidates(left = {}, right = {}) {
  if (findCandidateEntityIdentityConflict(left) || findCandidateEntityIdentityConflict(right)) return false;
  if (haveDisjointCandidateEntityTargets(left, right)) return false;
  if (haveSameCandidateEntityTarget(left, right)) return true;
  if (!haveCompatibleCandidateNames(left, right)) return false;
  if (haveSharedCandidateSourceUrl(left, right)) return true;
  return haveSameFundingEvent(left, right);
}

function haveSharedCandidateSourceUrl(left = {}, right = {}) {
  const leftUrls = new Set(candidateSourceUrlKeys(left));
  return leftUrls.size > 0 && candidateSourceUrlKeys(right).some((url) => leftUrls.has(url));
}

function candidateSourceUrlKeys(candidate = {}) {
  return Array.from(new Set([
    candidate.sourceUrl,
    ...(Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : [])
  ].map(normalizeCandidateSourceUrl).filter(Boolean)));
}

function haveSameFundingEvent(left = {}, right = {}) {
  const leftAmount = normalizeFundingAmountKey(left.fundingAmount || left.amount);
  const rightAmount = normalizeFundingAmountKey(right.fundingAmount || right.amount);
  if (!leftAmount || leftAmount !== rightAmount) return false;
  const leftRound = normalizeKeyPart(left.fundingRound || left.round);
  const rightRound = normalizeKeyPart(right.fundingRound || right.round);
  if (leftRound && rightRound && leftRound !== rightRound) return false;
  const leftDate = parseFundingEventDate(left.fundingDate || left.sourcePublishedAt);
  const rightDate = parseFundingEventDate(right.fundingDate || right.sourcePublishedAt);
  return !leftDate || !rightDate || Math.abs(leftDate - rightDate) <= 45 * 24 * 60 * 60 * 1000;
}

function parseFundingEventDate(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function normalizeCandidateSourceUrl(value = "") {
  return sourceUrlComparisonKey(normalizeText(value));
}

function mergeCandidate(oldCandidate = {}, nextCandidate = {}) {
  oldCandidate = normalizeCandidateDecisionState(oldCandidate);
  nextCandidate = normalizeCandidateDecisionState(nextCandidate);
  const sourceUrls = Array.from(new Set([
    ...(Array.isArray(oldCandidate.sourceUrls) ? oldCandidate.sourceUrls : []),
    oldCandidate.sourceUrl,
    ...(Array.isArray(nextCandidate.sourceUrls) ? nextCandidate.sourceUrls : []),
    nextCandidate.sourceUrl
  ].filter(Boolean)));
  const survivor = selectCandidateSurvivor(oldCandidate, nextCandidate);
  const secondary = survivor === oldCandidate ? nextCandidate : oldCandidate;
  return reconcileCandidateWorkflowState({
    ...oldCandidate,
    ...nextCandidate,
    id: survivor.id || oldCandidate.id || nextCandidate.id,
    workflowRevision: Math.max(Number(survivor.workflowRevision || 0),
      survivor.id === secondary.id ? Number(secondary.workflowRevision || 0) : 0),
    linkedEntryId: survivor.linkedEntryId || secondary.linkedEntryId || "",
    existingCompanyId: survivor.existingCompanyId || secondary.existingCompanyId || "",
    publishedEntryId: survivor.publishedEntryId || secondary.publishedEntryId || "",
    publishedUsCompanyId: survivor.publishedUsCompanyId || secondary.publishedUsCompanyId || "",
    status: keepStatus(oldCandidate.status, nextCandidate.status),
    sourceUrl: oldCandidate.sourceUrl || nextCandidate.sourceUrl || "",
    sourceUrls,
    sourceEvidence: mergeSourceEvidence(oldCandidate.sourceEvidence, nextCandidate.sourceEvidence),
    ...buildEvidenceRefresh(oldCandidate, nextCandidate),
    discoveredAt: oldCandidate.discoveredAt || nextCandidate.discoveredAt || "",
    firstSeenAt: oldCandidate.firstSeenAt || nextCandidate.firstSeenAt || nextCandidate.discoveredAt || "",
    decisions: [...(oldCandidate.decisions || []), ...(nextCandidate.decisions || [])]
  });
}

function buildEvidenceRefresh(current, incoming) {
  if (current.evidenceRefresh) return { evidenceRefresh: current.evidenceRefresh };
  if (current.status !== "evidence_pending" || !current.evidenceRetryExhaustedAt
    || current.enrichmentStatus === "running"
    || !haveSameFundingEvent(current, incoming)) return {};
  const knownUrls = new Set([
    ...candidateSourceUrlKeys(current),
    ...[current.sourceMaterials, current.sourceEvidence, current.sourceClassifications, current.rejectedSourceAttempts]
      .flatMap(items => Array.isArray(items) ? items : [])
      .map(item => normalizeCandidateSourceUrl(item?.sourceUrl || item?.url))
  ]);
  const sourceUrl = [incoming.sourceUrl, ...(Array.isArray(incoming.sourceUrls) ? incoming.sourceUrls : [])].find(url => {
    const normalized = normalizeCandidateSourceUrl(url);
    if (!normalized || knownUrls.has(normalized)) return false;
    const source = classifyUsCompanySource({ url, title: incoming.sourceTitle, searchSummary: incoming.sourceExcerpt });
    return !source.blocked && source.sourceStrength !== "weak";
  });
  return sourceUrl ? {
    evidenceRefresh: { sourceUrl },
    evidencePendingReason: "已发现同轮融资的新来源，等待定向复审。"
  } : {};
}

function selectCandidateSurvivor(oldCandidate = {}, nextCandidate = {}) {
  const oldRank = candidateSurvivorRank(oldCandidate);
  const nextRank = candidateSurvivorRank(nextCandidate);
  if (oldRank !== nextRank) return oldRank > nextRank ? oldCandidate : nextCandidate;
  const oldFirstSeen = Date.parse(oldCandidate.firstSeenAt || oldCandidate.discoveredAt || "");
  const nextFirstSeen = Date.parse(nextCandidate.firstSeenAt || nextCandidate.discoveredAt || "");
  if (Number.isFinite(oldFirstSeen) && Number.isFinite(nextFirstSeen) && oldFirstSeen !== nextFirstSeen) {
    return oldFirstSeen < nextFirstSeen ? oldCandidate : nextCandidate;
  }
  return oldCandidate.id ? oldCandidate : nextCandidate;
}

function candidateSurvivorRank(candidate = {}) {
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.status === "published_new") return 3;
  if (candidate.status === "linked_existing" || candidate.matchStatus === "linked_existing") return 2;
  if (candidate.linkedEntryId || candidate.existingCompanyId) return 1;
  return 0;
}

function mergeSourceEvidence(a = [], b = []) {
  const rows = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])];
  const seen = new Set();
  return rows.filter((item) => {
    const key = [item?.field, item?.sourceUrl, JSON.stringify(item?.value)].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function keepStatus(oldStatus = "", nextStatus = "") {
  const oldValue = normalizeText(oldStatus);
  const nextValue = normalizeText(nextStatus);
  if (!oldValue) return nextValue || "discovered";
  if (!nextValue) return oldValue;
  return statusRank(nextValue) >= statusRank(oldValue) ? nextValue : oldValue;
}

module.exports = {
  canMergeCandidates,
  candidateIdentityKey,
  dedupeCandidates,
  extractCompanyNameFromFundingTitle,
  extractFundingAmount,
  extractFundingRound,
  extractInvestors,
  isExcludedFundingNews,
  looksLikeFundingItem,
  mergeCandidates,
  normalizeCompanyName,
  normalizeText
};
