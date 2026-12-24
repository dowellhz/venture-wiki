"use strict";

const {
  cleanId,
  cleanIndustry,
  cleanText,
  collectSourceTitles,
  dedupeStrings,
  extractUrls,
  findUsCompanyForCandidate,
  isDateInWindow,
  isExcludedStatus,
  isSuccessfulRadarCandidate,
  normalizeDateOnly,
  normalizeEventStatus,
  normalizeStringList,
  numberOrNull,
  pickEventDate
} = require("./common-utils.js");
const { countFinancingSignals, extractCompanyFinancing, hasFinancingSignal } = require("./financing-extractor.js");
const {
  createUsCompanyReference,
  createWikiEntryCompanyReference
} = require("./company-reference.js");
const { finalizeEvent, hasWeeklyEventFinancingEvidence } = require("./event-normalizer.js");
const { projectWeeklyFinancingTopicEvidence } = require("./topic-evidence.js");

function normalizeUsFinancingCandidate(candidate = {}, context = {}, window = {}) {
  if (!candidate || typeof candidate !== "object") return null;
  if (isSyntheticGeneratedUsCompanyCandidate(candidate)) return null;
  if (!isSuccessfulRadarCandidate(candidate)) return null;
  if (isExcludedStatus(candidate.status, candidate.archiveReason, candidate.failureReason, candidate.decisionReason)) return null;
  const companyName = cleanText(candidate.nameEn || candidate.companyName || candidate.name || candidate.title);
  if (!companyName) return null;
  const company = findUsCompanyForCandidate(candidate, context);
  const candidateDate = pickEventDate(candidate, ["financingDate", "fundingDate", "announcedAt", "lastSeenAt", "discoveredAt", "firstSeenAt", "createdAt", "updatedAt"]);
  if (!isDateInWindow(candidateDate, window)) return null;
  const financing = resolveCandidateFinancing(candidate, company, candidateDate, window);
  const entryId = cleanText(candidate.publishedUsCompanyId || candidate.publishedEntryId || candidate.entryId || company?.id);
  const companyReference = candidate.publishedEntryId && !candidate.publishedUsCompanyId
    ? createWikiEntryCompanyReference(entryId)
    : createUsCompanyReference(entryId);
  const event = finalizeEvent({
    id: `weekly_event_us_${cleanId(candidate.id || company?.id || companyName)}`,
    region: "OVERSEAS",
    companyName,
    displayName: companyName,
    aliases: normalizeStringList(candidate.aliases || company?.aliases),
    industry: cleanIndustry(candidate.industry || candidate.sector || candidate.category || company?.industry || company?.category),
    tags: normalizeStringList(candidate.tags || company?.tags),
    financingDate: normalizeDateOnly(financing.date),
    financingRound: cleanText(financing.round),
    financingAmount: cleanText(financing.amount),
    investors: normalizeStringList(financing.investors),
    summary: cleanText(company?.summary || candidate.summary || candidate.description),
    business: cleanText(candidate.business || company?.business || company?.description),
    sourceUrls: dedupeStrings([
      ...extractUrls(financing.sourceUrl),
      ...extractUrls(financing.sourceUrls),
      ...extractUrls(financing.sourceRefs),
      ...extractUrls(candidate.sourceUrl),
      ...extractUrls(candidate.sourceUrls),
      ...extractUrls(candidate.sources),
      ...extractUrls(candidate.evidence),
      ...extractUrls(candidate.website || company?.website)
    ]),
    sourceTitles: dedupeStrings([
      ...collectSourceTitles(financing, []),
      ...collectSourceTitles(candidate, [])
    ]),
    entryId,
    ...companyReference,
    radarCandidateId: cleanText(candidate.id || candidate.candidateId),
    status: normalizeEventStatus(candidate.status, company),
    qualityScore: numberOrNull(candidate.qualityScore ?? candidate.confidence),
    createdAt: cleanText(candidate.createdAt || candidate.discoveredAt || candidate.firstSeenAt),
    updatedAt: cleanText(candidate.updatedAt || candidate.lastSeenAt),
    topicEvidence: projectWeeklyFinancingTopicEvidence(company, candidate)
  });
  return hasWeeklyEventFinancingEvidence(event) ? event : null;
}

function resolveCandidateFinancing(candidate = {}, company = null, candidateDate, window = {}) {
  const candidateFinancing = {
    date: candidateDate,
    round: candidate.financingRound || candidate.round || candidate.stage || candidate.fundingRound,
    amount: candidate.financingAmount || candidate.amount || candidate.fundingAmount,
    investors: candidate.investors || candidate.investorNames || candidate.leadInvestors
  };
  if (!company) return candidateFinancing;
  const companyFinancing = extractCompanyFinancing(company);
  const companyDate = pickEventDate(companyFinancing, ["financingDate", "fundingDate", "date", "announcedAt"]);
  if (!isDateInWindow(companyDate, window)) return candidateFinancing;
  return {
    ...candidateFinancing,
    ...companyFinancing,
    date: companyDate,
    round: companyFinancing.round || companyFinancing.financingRound || companyFinancing.stage || companyFinancing.fundingRound || candidateFinancing.round,
    amount: companyFinancing.amount || companyFinancing.financingAmount || companyFinancing.fundingAmount || candidateFinancing.amount,
    investors: companyFinancing.investors || companyFinancing.investorNames || companyFinancing.leadInvestors || candidateFinancing.investors
  };
}

function normalizeUsCompanyRecord(company = {}, _context = {}, window = {}) {
  if (!company || typeof company !== "object") return null;
  if (isSyntheticGeneratedUsCompanyCandidate(company)) return null;
  if (isExcludedStatus(company.status)) return null;
  const companyName = cleanText(company.title || company.nameEn || company.companyName);
  if (!companyName) return null;
  const financing = extractCompanyFinancing(company);
  const date = pickEventDate(financing, ["financingDate", "fundingDate", "date", "announcedAt"]) || pickEventDate(company, ["createdAt", "updatedAt"]);
  if (!isDateInWindow(date, window)) return null;
  if (!hasFinancingSignal(financing, company)) return null;
  const event = finalizeUsCompanyEvent(company, financing, date, `weekly_event_us_company_${cleanId(company.id || companyName)}`);
  return hasWeeklyEventFinancingEvidence(event) ? event : null;
}

function normalizeUsCompanyBackfillEvent(company = {}, existingKeys = new Set(), identityKey = (value) => value) {
  if (!company || typeof company !== "object") return null;
  if (isSyntheticGeneratedUsCompanyCandidate(company)) return null;
  if (isExcludedStatus(company.status)) return null;
  const companyName = cleanText(company.title || company.nameEn || company.companyName);
  const key = identityKey(companyName);
  if (!companyName || existingKeys.has(key)) return null;
  const financing = extractCompanyFinancing(company);
  const financingSignalCount = countFinancingSignals(company);
  if (!hasFinancingSignal(financing, company) && !financingSignalCount) return null;
  const ingestedAt = pickEventDate(company, ["createdAt", "ingestedAt", "updatedAt"]) || new Date(0);
  const event = finalizeUsCompanyEvent(company, financing, pickEventDate(financing, ["financingDate", "fundingDate", "date", "announcedAt"]) || ingestedAt, `weekly_backfill_us_${cleanId(company.id || companyName)}`, {
    isBackfill: true,
    backfillReason: "最近入库公司融资信息补足",
    financingSignalCount,
    ingestedAt: normalizeDateOnly(ingestedAt)
  });
  return hasWeeklyEventFinancingEvidence(event) ? event : null;
}

function finalizeUsCompanyEvent(company = {}, financing = {}, date, id, extra = {}) {
  const entryId = cleanText(company.id);
  return finalizeEvent({
    id,
    region: "OVERSEAS",
    companyName: cleanText(company.title || company.nameEn || company.companyName),
    displayName: cleanText(company.title || company.nameEn || company.companyName),
    aliases: normalizeStringList(company.aliases),
    industry: cleanIndustry(company.industry || company.category),
    tags: normalizeStringList(company.tags),
    financingDate: normalizeDateOnly(date),
    financingRound: cleanText(financing.round || financing.financingRound || financing.stage || financing.fundingRound || ""),
    financingAmount: cleanText(financing.amount || financing.financingAmount || financing.fundingAmount || ""),
    investors: normalizeStringList(financing.investors || financing.investorNames || ""),
    summary: cleanText(company.summary || company.description),
    business: cleanText(company.business || company.description),
    sourceUrls: dedupeStrings([...extractUrls(company.website), ...extractUrls(financing.sourceUrl), ...extractUrls(financing.sourceUrls)]),
    sourceTitles: collectSourceTitles(financing, []),
    entryId,
    ...createUsCompanyReference(entryId),
    radarCandidateId: "",
    status: extra.isBackfill ? "published" : normalizeEventStatus(company.status, company),
    qualityScore: numberOrNull(company.qualityScore),
    whyItMatters: "",
    createdAt: cleanText(company.createdAt || company.ingestedAt),
    updatedAt: cleanText(company.updatedAt),
    topicEvidence: projectWeeklyFinancingTopicEvidence(company),
    ...extra
  });
}

function isSyntheticGeneratedUsCompanyCandidate(candidate = {}) {
  if (candidate.syntheticRadarCandidate) return true;
  const sourceType = String(candidate.sourceType || "").trim().toLowerCase();
  const discoverySource = String(candidate.discoverySource || "").trim().toLowerCase();
  const candidateKey = String(candidate.candidateKey || "").trim().toLowerCase();
  const sourceUrl = String(candidate.sourceUrl || "").trim().toLowerCase();
  if (sourceType === "us_company_record") return true;
  if (sourceType === "manual" || discoverySource === "manual") return true;
  if (candidateKey.startsWith("manual:")) return true;
  return sourceUrl.startsWith("us-company-radar://manual/");
}

module.exports = {
  normalizeUsCompanyBackfillEvent,
  normalizeUsCompanyRecord,
  normalizeUsFinancingCandidate
};
