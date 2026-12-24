const { directoryItemIdentityKey } = require("./candidate-workflow-service.js");
const {
  readInvestmentFieldText,
  readStructuredCategory,
  readStructuredFunding,
  readStructuredWebsite
} = require("./directory-service.js");
const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { buildChinaCompanyClassificationMetrics } = require("./china-company-classification.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const { projectCandidateStatus } = require("./candidate-status-projection.js");

function buildMetrics(candidates = [], options = {}) {
  const operational = buildCandidateOperationalMetrics(candidates);
  const radarCandidateCount = Number.isFinite(Number(options.radarCandidateCount)) ? Number(options.radarCandidateCount) : candidates.length;
  const directoryItemCount = Number.isFinite(Number(options.directoryItemCount)) ? Number(options.directoryItemCount) : operational.published;
  return {
    ...operational,
    total: candidates.length,
    totalCandidates: radarCandidateCount,
    displayedCandidates: candidates.length,
    generatedCompanies: directoryItemCount,
    strongSource: candidates.filter((item) => item.sourceStrength === "strong").length,
    blockingReasons: buildBlockingReasonMetrics(candidates),
    chinaCompanyClassification: buildChinaCompanyClassificationMetrics(candidates)
  };
}

function buildBlockingReasonMetrics(candidates = []) {
  const activeCandidates = candidates.filter(isActiveRadarCandidate);
  const missingItems = (candidate) => resolveCandidateDecision(candidate)?.missing || [];
  const hasMissing = (candidate, pattern) => (Array.isArray(missingItems(candidate)) ? missingItems(candidate) : [])
    .some((item) => pattern.test(String(item || "")));
  return {
    positioning: activeCandidates.filter((candidate) => hasMissing(candidate, /公司定位/)).length,
    funding: activeCandidates.filter((candidate) => hasMissing(candidate, /融资字段/)).length,
    sources: activeCandidates.filter((candidate) => hasMissing(candidate, /独立来源|强来源/)).length,
    retryExhausted: activeCandidates.filter((candidate) => (
      Number(candidate.enrichmentAttempts || 0) >= 2
      && hasMissing(candidate, /公司定位|融资字段|独立来源|强来源/)
    )).length,
    staleRunning: activeCandidates.filter((candidate) => candidate.enrichmentStatus === "running"
      && Date.now() - Date.parse(candidate.enrichmentStartedAt || candidate.updatedAt || "") > 30 * 60 * 1000).length
  };
}

function buildCandidateOperationalMetrics(candidates = []) {
  return {
    active: candidates.filter(isActiveRadarCandidate).length,
    discovered: candidates.filter(isDiscoveredRadarCandidate).length,
    enriched: candidates.filter(isEnrichedPendingRadarCandidate).length,
    ready: candidates.filter((item) => projectCandidateStatus(item).mainState === "ready").length,
    publishRetryExhausted: candidates.filter((item) => isActiveRadarCandidate(item)
      && (item.ingestRetryExhaustedAt || item.publishCheckpoint?.status === "retry_exhausted")).length,
    ingesting: candidates.filter((item) => ["queued", "running"].includes(String(item.ingestStatus || ""))).length,
    published: candidates.filter(isPublishedRadarCandidate).length,
    linked: candidates.filter(isLinkedOnlyCandidate).length,
    archived: candidates.filter(isArchivedRadarCandidate).length,
    failed: candidates.filter(isFailedRadarCandidate).length
  };
}

function buildDirectoryMetrics(candidates = []) {
  return {
    total: candidates.length,
    published: candidates.filter(isPublishedRadarCandidate).length,
    linked: candidates.filter(isLinkedOnlyCandidate).length
  };
}

function isPublishedRadarCandidate(item = {}) {
  return item.status === "published_new" || Boolean(item.publishedEntryId || item.publishedUsCompanyId);
}

function isLinkedOnlyCandidate(item = {}) {
  return item.status === "linked_existing" || (
    Boolean(item.linkedEntryId)
    && item.matchStatus === "linked_existing"
    && !isPublishedRadarCandidate(item)
  );
}

function isArchivedRadarCandidate(item = {}) {
  return /^archived/.test(String(item.status || ""));
}

function isFailedRadarCandidate(item = {}) {
  return item.status === "failed" || item.enrichmentStatus === "failed" || item.ingestStatus === "failed";
}

function isDiscoveredRadarCandidate(item = {}) {
  return ["discovered", "discovered_weak", "enrichment_pending", "evidence_pending", "low_confidence"].includes(String(item.status || "discovered"));
}

function isEnrichedPendingRadarCandidate(item = {}) {
  return item.enrichmentStatus === "succeeded"
    && !isPublishedRadarCandidate(item)
    && !isLinkedOnlyCandidate(item)
    && !isArchivedRadarCandidate(item);
}

function isActiveRadarCandidate(item = {}) {
  return !isPublishedRadarCandidate(item) && !isLinkedOnlyCandidate(item) && !isArchivedRadarCandidate(item);
}

function entryToDirectoryItem(entry = {}) {
  if (!entry?.id) return null;
  const isNativeUsCompany = entry.usCompanyNative || entry.usCompanyStorageVersion >= 2 || entry.type === "US公司";
  const funding = readStructuredFunding(entry);
  return {
    id: `entry:${entry.id}`,
    nameEn: entry.title || entry.nameEn || entry.companyName || "",
    companyName: entry.title || entry.companyName || "",
    status: "published_new",
    oneLinerZh: entry.summary || entry.description || entry.companyIntroData?.basicInfo?.summary || "",
    website: readStructuredWebsite(entry),
    fundingRound: entry.fundingRound || funding.round || "",
    fundingAmount: entry.fundingAmount || funding.amount || "",
    investors: entry.investors || funding.investors || "",
    categoryText: readStructuredCategory(entry),
    investmentFieldText: readInvestmentFieldText(entry),
    publishedEntryId: isNativeUsCompany ? "" : entry.id,
    publishedUsCompanyId: entry.id,
    publishedEntryTitle: entry.title || "",
    updatedAt: entry.updatedAt || entry.updated_at || "",
    tags: Array.isArray(entry.tags) ? entry.tags : []
  };
}

function mergeDirectoryItems(entries = [], candidates = []) {
  const merged = [];
  const seen = new Set();
  for (const item of [...entries, ...candidates]) {
    const keys = directoryItemIdentityKeys(item);
    if (!keys.length || keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    merged.push(item);
  }
  return merged;
}

function mergeStatusCandidatesWithDirectoryItems(candidates = [], directoryItems = []) {
  const merged = [];
  const seen = new Set();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const normalized = normalizeStatusCandidate(candidate);
    const keys = statusCandidateIdentityKeys(normalized);
    if (keys.length && keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    merged.push(normalized);
  }
  for (const item of Array.isArray(directoryItems) ? directoryItems : []) {
    const keys = statusCandidateIdentityKeys(item);
    if (!keys.length || keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    merged.push(directoryItemToStatusCandidate(item));
  }
  return merged;
}

function directoryItemToStatusCandidate(item = {}) {
  const companyId = String(item.publishedUsCompanyId || item.usCompanyId || item.publishedEntryId || item.linkedEntryId || item.id || "").replace(/^entry:/, "");
  return {
    ...item,
    id: companyId || item.id,
    nameEn: item.nameEn || item.companyName || item.publishedEntryTitle || "",
    companyName: item.companyName || item.nameEn || item.publishedEntryTitle || "",
    status: item.status || "published_new",
    ingestStatus: item.ingestStatus || "completed",
    publishedEntryId: item.publishedEntryId || "",
    publishedUsCompanyId: item.publishedUsCompanyId || companyId,
    publishedEntryTitle: item.publishedEntryTitle || item.nameEn || item.companyName || "",
    syntheticRadarCandidate: true,
    sourceType: item.sourceType || "us_company_record"
  };
}

function normalizeStatusCandidate(item = {}) {
  if (!isPublishedRadarCandidate(item) || /^archived/.test(String(item.status || ""))) return item;
  return { ...item, status: "published_new", ingestStatus: item.ingestStatus || "completed" };
}

function directoryItemIdentityKeys(item = {}) {
  const ids = [item.publishedUsCompanyId, item.usCompanyId, item.publishedEntryId, item.linkedEntryId, String(item.id || "").replace(/^entry:/, "")]
    .map((value) => String(value || "").trim()).filter(Boolean);
  if (ids.length) return ids.map((id) => `id:${id}`);
  const name = directoryItemIdentityKey(item);
  return name ? [name] : [];
}

function statusCandidateIdentityKeys(item = {}) {
  const ids = [item.publishedUsCompanyId, item.usCompanyId, item.publishedEntryId, item.linkedEntryId, String(item.id || "").replace(/^entry:/, "")]
    .map((value) => String(value || "").trim()).filter(Boolean);
  const keys = ids.map((id) => `id:${id}`);
  const name = normalizeUsCompanyLookupName(item.nameEn || item.companyName || item.publishedEntryTitle || item.linkedEntryTitle || "");
  if (name) keys.push(`name:${name}`);
  return Array.from(new Set(keys));
}

function normalizeDirectoryFilter(value = "all") {
  const normalized = String(value || "all").trim();
  return ["all", "published", "linked"].includes(normalized) ? normalized : "all";
}

function normalizeDirectorySort(value = "updated_desc") {
  const normalized = String(value || "updated_desc").trim();
  return ["updated_desc", "name_asc", "funding_desc"].includes(normalized) ? normalized : "updated_desc";
}

function normalizeSearch(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function applyDirectoryFilter(candidates = [], filter = "all") {
  if (filter === "published") return candidates.filter((item) => item.status === "published_new" || item.publishedEntryId || item.publishedUsCompanyId);
  if (filter === "linked") return candidates.filter(isLinkedOnlyCandidate);
  return candidates;
}

function applyDirectorySearch(candidates = [], query = "") {
  const tokens = normalizeSearch(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return candidates;
  return candidates.filter((item) => {
    const haystack = [
      item.nameEn,
      item.companyName,
      item.website,
      item.oneLinerZh,
      item.oneLinerEn,
      item.descriptionZh,
      item.fundingRound,
      item.fundingAmount,
      item.investors,
      item.investmentFieldText,
      item.headquartersText,
      item.sourceTitle,
      item.linkedEntryTitle,
      item.publishedEntryTitle
    ].filter(Boolean).join(" ").toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

function sortDirectoryCandidates(candidates = [], sort = "updated_desc") {
  const normalized = normalizeDirectorySort(sort);
  const list = candidates.slice();
  if (normalized === "name_asc") {
    return list.sort((a, b) => String(a.nameEn || a.companyName || "").localeCompare(String(b.nameEn || b.companyName || "")));
  }
  if (normalized === "funding_desc") {
    return list.sort((a, b) => String(b.fundingDate || b.sourcePublishedAt || b.updatedAt || "").localeCompare(String(a.fundingDate || a.sourcePublishedAt || a.updatedAt || "")));
  }
  return list.sort((a, b) => String(b.updatedAt || b.linkedAt || b.ingestCompletedAt || "").localeCompare(String(a.updatedAt || a.linkedAt || a.ingestCompletedAt || "")));
}

function normalizeLimit(value, fallback, max) {
  return Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
}

module.exports = {
  buildBlockingReasonMetrics,
  applyDirectoryFilter,
  applyDirectorySearch,
  buildDirectoryMetrics,
  buildMetrics,
  entryToDirectoryItem,
  mergeDirectoryItems,
  mergeStatusCandidatesWithDirectoryItems,
  normalizeDirectoryFilter,
  normalizeDirectorySort,
  normalizeLimit,
  normalizeSearch,
  sortDirectoryCandidates
};
