"use strict";

const {
  cleanId,
  cleanIndustry,
  cleanText,
  collectRelatedSources,
  collectSourceTitles,
  dedupeStrings,
  extractUrls,
  getEntryBasicInfo,
  getEntrySectionText,
  isDateInWindow,
  isDigestRegion,
  isExcludedStatus,
  normalizeDateOnly,
  normalizeStringList,
  numberOrNull,
  parseDate,
  pickEventDate
} = require("./common-utils.js");
const {
  countFinancingSignals,
  extractEntryFinancing,
  hasEntryFinancingSignal
} = require("./financing-extractor.js");
const { finalizeEvent } = require("./event-normalizer.js");
const { createWikiEntryCompanyReference } = require("./company-reference.js");
const { hasChinaCompanyEvidence, isLatinCompanyName, resolveEntryRegion } = require("./region-resolver.js");
const { projectWeeklyFinancingTopicEvidence } = require("./topic-evidence.js");
const { applyWeeklyFinancingReportRegionPolicy } = require("./weekly-financing-report-region-policy.js");

function normalizeSuccessfulRadarEntryEvent(entry = {}, context = {}, window = {}, options = {}) {
  if (!isSuccessfulPublishedEntry(entry)) return null;
  const radarSource = findRadarOriginSource(entry, context);
  if (!radarSource) return null;
  const event = normalizeEntryBackfillEvent(entry, context, new Set(), (value) => value, options);
  if (!event) return null;
  if (event.region === "CN" && looksLikeForeignSuccessfulRadarEntry(entry, event)) return null;
  const eventDate = parseDateForWindow(event.financingDate || event.ingestedAt || entry.createdAt || entry.updatedAt);
  if (!isDateInWindow(eventDate, window)) return null;
  return {
    ...event,
    id: `weekly_event_radar_entry_${cleanId(entry.id || entry.title)}`,
    isBackfill: false,
    backfillReason: "",
    status: "published",
    radarCandidateId: cleanText(entry.radarCandidateId || radarSource.meta?.candidateId || radarSource.id),
    radarEntryId: cleanText(entry.id),
    sourceTitles: dedupeStrings([...(event.sourceTitles || []), radarSource.title || "融资雷达成功入库条目"])
  };
}

function normalizeEntryBackfillEvent(entry = {}, context = {}, existingKeys = new Set(), identityKey = (value) => value, options = {}) {
  if (!entry || typeof entry !== "object") return null;
  if (entry.type && entry.type !== "公司") return null;
  if (isExcludedStatus(entry.status)) return null;
  const companyName = cleanText(entry.title || entry.companyName || entry.name);
  const key = identityKey(companyName);
  if (!companyName || existingKeys.has(key)) return null;
  const financing = extractEntryFinancing(entry);
  const financingSignalCount = countFinancingSignals(entry);
  if (!hasEntryFinancingSignal(entry, financingSignalCount)) return null;
  const relatedSources = collectRelatedSources({}, entry, context);
  const ingestedAt = pickEventDate(entry, ["createdAt", "ingestedAt", "updatedAt"]) || new Date(0);
  const persistedRegion = cleanText(entry.companyRegion).toUpperCase();
  const explicitRegionOverride = cleanText(options.regionOverride).toUpperCase();
  const shouldRefreshAutomaticRegion = Number(entry.companyRegionDetails?.classifierVersion || 0) > 0;
  const persistedRegionOverride = !shouldRefreshAutomaticRegion && isDigestRegion(persistedRegion)
    ? persistedRegion
    : "";
  const baseRegionResolution = explicitRegionOverride || persistedRegionOverride
    ? buildPersistedRegionResolution(entry, explicitRegionOverride || persistedRegionOverride)
    : resolveEntryRegion(entry, relatedSources, { defaultRegion: inferEntryDefaultRegion(entry, financing) });
  const regionResolution = applyWeeklyFinancingReportRegionPolicy(baseRegionResolution, {
    domesticRadarOrigin: relatedSources.some(isRadarOriginSource)
  });
  if (!isDigestRegion(regionResolution.region)) return null;
  const targetRegion = cleanText(options.targetRegion).toUpperCase();
  if (targetRegion && regionResolution.region !== targetRegion) return null;
  const entryId = cleanText(entry.id);
  const event = finalizeEvent({
    id: `weekly_backfill_${String(regionResolution.region).toLowerCase()}_${cleanId(entry.id || companyName)}`,
    region: regionResolution.region,
    sourceRegion: regionResolution.region,
    regionResolution,
    companyName,
    displayName: companyName,
    aliases: normalizeStringList(entry.companyAliases || entry.aliases),
    industry: cleanIndustry(entry.industry || getEntryBasicInfo(entry, "所属行业")),
    tags: normalizeStringList(entry.tags),
    financingDate: normalizeDateOnly(pickEventDate(financing, ["financingDate", "date", "announcedAt"]) || ingestedAt),
    financingRound: cleanText(financing.round || financing.financingRound || financing.stage || ""),
    financingAmount: cleanText(financing.amount || financing.financingAmount || ""),
    investors: normalizeStringList(financing.investors || financing.investorNames || ""),
    summary: cleanText(entry.summary || entry.description),
    business: cleanText(entry.businessOverview || getEntrySectionText(entry, "产品与服务")),
    sourceUrls: dedupeStrings(relatedSources.flatMap((source) => extractUrls(source.url || source.path || source.sourceUrl))),
    sourceTitles: collectSourceTitles({}, relatedSources),
    entryId,
    ...createWikiEntryCompanyReference(entryId),
    status: "published",
    qualityScore: numberOrNull(entry.qualityScore),
    createdAt: cleanText(entry.createdAt || entry.ingestedAt),
    updatedAt: cleanText(entry.updatedAt),
    isBackfill: true,
    backfillReason: "最近入库公司融资信息补足",
    financingSignalCount,
    ingestedAt: normalizeDateOnly(ingestedAt),
    topicEvidence: projectWeeklyFinancingTopicEvidence(entry)
  });
  if (event.region === "CN" && looksLikeForeignSuccessfulRadarEntry(entry, event)) return null;
  return event;
}

function buildPersistedRegionResolution(entry = {}, region = "") {
  const details = entry.companyRegionDetails && typeof entry.companyRegionDetails === "object"
    ? entry.companyRegionDetails
    : {};
  return {
    region,
    confidence: details.confidence || "high",
    reason: "公司持久化地区字段",
    countryCode: details.countryCode || "",
    countryName: details.countryName || "",
    evidence: details.evidence || entry.companyRegion || ""
  };
}

function isSuccessfulPublishedEntry(entry = {}) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.type && entry.type !== "公司") return false;
  return /已发布|published/i.test(String(entry.status || ""));
}

function findRadarOriginSource(entry = {}, context = {}) {
  const sourceIds = normalizeStringList(entry.sourceIds);
  for (const sourceId of sourceIds) {
    const source = context.sourcesById?.get(sourceId);
    if (isRadarOriginSource(source)) return source;
  }
  return null;
}

function isRadarOriginSource(source = {}) {
  if (!source || typeof source !== "object") return false;
  const text = [source.title, source.channel, source.sourceType, source.type, source.meta?.sourceType, source.meta?.origin].join(" ");
  return /融资雷达|financing\s*radar|radar/i.test(text);
}

function looksLikeForeignSuccessfulRadarEntry(entry = {}, event = {}) {
  const name = cleanText(event.companyName || entry.title);
  if (!isLatinCompanyName(name)) return false;
  const evidenceText = [
    name,
    event.financingAmount,
    event.financingValuation,
    event.summary,
    event.business,
    event.industry,
    ...(event.sourceTitles || []),
    entry.summary,
    getEntryBasicInfo(entry, "国家"),
    getEntryBasicInfo(entry, "总部地址"),
    getEntryBasicInfo(entry, "注册地"),
    getEntrySectionText(entry, "公司简介"),
    getEntrySectionText(entry, "公司基本信息"),
    getEntrySectionText(entry, "公司定位")
  ].join(" ");
  return !hasChinaCompanyEvidence(evidenceText);
}

function parseDateForWindow(value) {
  return parseDate(value);
}

function inferEntryDefaultRegion(entry = {}, financing = {}) {
  const name = cleanText(entry.title || entry.companyName || entry.name);
  const evidenceText = [
    name,
    entry.summary,
    entry.description,
    financing.amount,
    financing.financingAmount,
    financing.valuation,
    financing.financingValuation,
    financing.investors,
    getEntryBasicInfo(entry, "国家"),
    getEntryBasicInfo(entry, "总部地址"),
    getEntryBasicInfo(entry, "注册地"),
    getEntrySectionText(entry, "公司基本信息"),
    getEntrySectionText(entry, "公司定位")
  ].join(" ");
  if (isLatinCompanyName(name) && !hasChinaCompanyEvidence(evidenceText)) return "OVERSEAS";
  return "CN";
}

module.exports = {
  normalizeEntryBackfillEvent,
  normalizeSuccessfulRadarEntryEvent
};
