"use strict";

const {
  cleanId,
  cleanIndustry,
  cleanText,
  collectRelatedSources,
  collectSourceTitles,
  dedupeStrings,
  extractUrls,
  findEntryForCandidate,
  getEntryBasicInfo,
  getEntrySectionText,
  isDateInWindow,
  isDigestRegion,
  isExcludedStatus,
  isSuccessfulRadarCandidate,
  normalizeDateOnly,
  normalizeEventStatus,
  normalizeStringList,
  numberOrNull,
  pickEventDate
} = require("./common-utils.js");
const { finalizeEvent } = require("./event-normalizer.js");
const { createWikiEntryCompanyReference } = require("./company-reference.js");
const { resolveCnCandidateRegion } = require("./region-resolver.js");
const { projectWeeklyFinancingTopicEvidence } = require("./topic-evidence.js");
const { applyWeeklyFinancingReportRegionPolicy } = require("./weekly-financing-report-region-policy.js");

function normalizeCnFinancingCandidate(candidate = {}, context = {}, window = {}) {
  if (!candidate || typeof candidate !== "object") return null;
  if (!isSuccessfulRadarCandidate(candidate)) return null;
  if (isExcludedStatus(candidate.status, candidate.autoIngestStatus, candidate.ignoredReason, candidate.failureReason)) return null;
  const companyName = cleanText(candidate.companyName || candidate.name || candidate.title);
  if (!companyName) return null;
  const date = pickEventDate(candidate, ["financingDate", "date", "announcedAt", "createdAt", "updatedAt", "autoIngestAt"]);
  if (!isDateInWindow(date, window)) return null;
  const entry = findEntryForCandidate(candidate, context);
  const relatedSources = collectRelatedSources(candidate, entry, context);
  const sourceUrls = dedupeStrings([
    ...extractUrls(candidate.sourceUrl),
    ...extractUrls(candidate.sourceUrls),
    ...extractUrls(candidate.url),
    ...extractUrls(candidate.publicPages),
    ...relatedSources.flatMap((source) => extractUrls(source.url || source.path || source.sourceUrl))
  ]);
  const regionResolution = applyWeeklyFinancingReportRegionPolicy(
    resolveCnCandidateRegion(candidate, entry, relatedSources, { companyName, sourceUrls }),
    { domesticRadarOrigin: true }
  );
  if (!isDigestRegion(regionResolution.region)) return null;
  const entryId = cleanText(candidate.publishedEntryId || candidate.entryId || entry?.id);
  return finalizeEvent({
    id: `weekly_event_${String(regionResolution.region).toLowerCase()}_${cleanId(candidate.id || candidate.candidateId || companyName)}`,
    region: regionResolution.region,
    sourceRegion: "CN",
    regionResolution,
    companyName,
    displayName: companyName,
    aliases: normalizeStringList(entry?.companyAliases || entry?.aliases || candidate.aliases),
    industry: cleanIndustry(candidate.industry || candidate.sector || entry?.industry || getEntryBasicInfo(entry, "所属行业")),
    tags: normalizeStringList(candidate.tags || entry?.tags),
    financingDate: normalizeDateOnly(date),
    financingRound: cleanText(candidate.financingRound || candidate.round || candidate.stage),
    financingAmount: cleanText(candidate.financingAmount || candidate.amount),
    investors: normalizeStringList(candidate.investors || candidate.investor || candidate.investorNames),
    summary: cleanText(entry?.summary || candidate.summary || candidate.description),
    business: cleanText(candidate.business || entry?.businessOverview || getEntrySectionText(entry, "产品与服务")),
    whyItMatters: cleanText(candidate.whyItMatters || candidate.reason || ""),
    sourceUrls,
    sourceTitles: collectSourceTitles(candidate, relatedSources),
    entryId,
    ...createWikiEntryCompanyReference(entryId),
    radarCandidateId: cleanText(candidate.id || candidate.candidateId),
    status: normalizeEventStatus(candidate.autoIngestStatus || candidate.status, entry),
    qualityScore: numberOrNull(candidate.qualityScore ?? candidate.score),
    createdAt: cleanText(candidate.createdAt),
    updatedAt: cleanText(candidate.updatedAt || candidate.autoIngestAt),
    topicEvidence: projectWeeklyFinancingTopicEvidence(entry, candidate)
  });
}

module.exports = {
  normalizeCnFinancingCandidate
};
