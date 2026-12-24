"use strict";

const {
  buildUsCompanyFieldEvidence: buildCopiedCompanyFieldEvidence,
  normalizeUsCompanyAnalysisResult
} = require("./profile-postprocessor.js");
const {
  buildUsCompanyFormattedSections
} = require("./profile-formatted-sections-service.js");
const {
  buildUsCompanyFieldEvidence,
  mergeUsCompanyFieldEvidence
} = require("./profile-evidence-builder.js");
const {
  buildUsCompanyTranslationFieldEvidence
} = require("./profile-translation-evidence-service.js");
const {
  buildUsCompanyTimeline,
  formatStandardTime
} = require("./profile-timeline-service.js");
const {
  buildUsCompanyIntroData,
  normalizeUsCompanyFounders,
  normalizeUsCompanyFounderProfiles,
  normalizeUsCompanyIntroFinancingData,
  preserveUsCompanyProfileExtras
} = require("./profile-intro-data-service.js");
const { sanitizeUsCompanyFundingProgress } = require("./profile-funding-progress-sanitizer.js");
const { ENTRY_STATES } = require("../entry/entry-state-machine.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const {
  applyUsCompanyProfileProjection
} = require("./us-company-profile-adapter.js");
const { createUsCompanyFundingService } = require("./funding/us-company-funding-service.js");
const { isCumulativeFundingAmount } = require("../shared-company/funding/funding-amount-scope.js");
const {
  CURRENT_FINANCING_SECTION,
  US_COMPANY_CORE_DETAIL_SECTIONS,
  buildUsCompanySections,
  buildUsCompanyFinancingRounds,
  cleanUsCompanyOptionalValue,
  cleanUsCompanySections,
  filterUsCompanyDetailSections,
  isPlaceholderSectionValue,
  normalizeUsFundingRoundForCompanyFormatter
} = require("./profile-core-sections.js");

const usCompanyFundingService = createUsCompanyFundingService();

function buildUsCompanyProfile(candidate = {}, {
  sources = [],
  versions = [],
  referenceCode = "",
  companyProfileV2Options = {}
} = {}) {
  candidate = usCompanyFundingService.apply(candidate);
  const title = candidate.title || candidate.nameEn || candidate.companyName || "US 公司";
  const summary = candidate.summary || candidate.oneLinerZh || candidate.descriptionZh || candidate.oneLinerEn || "";
  const sections = buildUsCompanySections(candidate);
  const companyIntroData = buildUsCompanyIntroData(candidate, sections);
  const postprocessed = normalizeUsCompanyAnalysisResult({
    ...candidate,
    type: "公司",
    title,
    summary,
    companyIntro: candidate.companyIntro || buildUsCompanyIntro(candidate, sections),
    companyIntroData,
    sections,
    formattedSections: candidate.formattedSections || {},
    sources
  });
  const effectiveCompanyIntroData = preserveUsCompanyProfileExtras(
    normalizeUsCompanyIntroFinancingData(postprocessed.companyIntroData || companyIntroData, candidate),
    companyIntroData
  );
  const progressSanitized = sanitizeUsCompanyFundingProgress({
    sections: preserveUsCompanyCoreSections(postprocessed.sections || sections),
    companyIntroData: effectiveCompanyIntroData,
    companyIntro: postprocessed.companyIntro || buildUsCompanyIntro(candidate, sections),
    company: candidate,
    sources
  });
  const effectiveSections = progressSanitized.sections;
  const sanitizedCompanyIntroData = progressSanitized.companyIntroData;
  const sanitizedCompanyIntro = progressSanitized.companyIntro;
  const effectiveFormattedSections = buildUsCompanyFormattedSections(
    { ...candidate, formattedSections: postprocessed.formattedSections || candidate.formattedSections || {} },
    effectiveSections,
    sanitizedCompanyIntroData
  );
  const sourceIds = (sources || []).map((source) => source.id).filter(Boolean);
  let entry = usCompanyFundingService.apply({
    ...candidate,
    id: candidate.id || "",
    type: "公司",
    title: postprocessed.title || title,
    summary: postprocessed.summary || summary,
    companyIntro: sanitizeUsCompanyIntroOwnershipLabel(sanitizedCompanyIntro, sanitizedCompanyIntroData),
    companyIntroData: sanitizedCompanyIntroData,
    sections: effectiveSections,
    formattedSections: effectiveFormattedSections,
    sourceIds,
    referenceCode: referenceCode || candidate.referenceCode || "",
    usCompanyReferenceCode: referenceCode || candidate.referenceCode || "",
    sources,
    versions,
    timeline: buildUsCompanyTimeline(candidate, { versions }),
    tags: Array.from(new Set(["US", "US雷达", ...(Array.isArray(candidate.tags) ? candidate.tags : [])])),
    origin: candidate.origin || "us_company_radar",
    channel: candidate.channel || "US雷达",
    sourceType: candidate.sourceType || "US公司雷达",
    usCompanyRadar: {
      source: "us_company_radar",
      candidateId: candidate.candidateId || candidate.id || "",
      confidence: candidate.confidence || ""
    },
    updatedAt: candidate.updatedAt || candidate.updated_at || "",
    __usCompanyEntryLike: true
  });
  const copiedEvidence = buildCopiedCompanyFieldEvidence(entry, sources);
  const translatedEvidence = buildUsCompanyTranslationFieldEvidence(entry, sources, copiedEvidence);
  entry.fieldEvidence = mergeUsCompanyFieldEvidence(copiedEvidence, translatedEvidence);
  entry = applyUsCompanyProfileProjection(entry, {
    generatedAt: entry.updatedAt || "",
    ...companyProfileV2Options
  });
  return entry;
}

function preserveUsCompanyCoreSections(sections = {}) {
  const next = { ...(sections || {}) };
  for (const section of US_COMPANY_CORE_DETAIL_SECTIONS) {
    if (!Object.prototype.hasOwnProperty.call(next, section)) next[section] = "";
  }
  return next;
}

function sanitizeUsCompanyIntroOwnershipLabel(intro = "", companyIntroData = {}) {
  const text = String(intro || "");
  if (companyIntroData?.ownership) return text;
  return text
    .replace(/(?:\n\s*)?\d+[.、]\s*(?:融资与股东|融资信息)[\s\S]*$/m, "")
    .trim();
}

function buildUsCompanyRecord(candidate = {}, {
  companyId = "",
  now = new Date().toISOString(),
  sources = [],
  versions = [],
  companyProfileV2Options = {}
} = {}) {
  const founders = normalizeUsCompanyFounders(candidate);
  const base = {
    ...candidate,
    ...buildUsCompanyRecordIdentity(candidate, companyId, now),
    ...buildUsCompanyRecordFunding(candidate),
    ...buildUsCompanyRecordSources(candidate),
    founders,
    founderProfiles: normalizeUsCompanyFounderProfiles(candidate, founders)
  };
  const profile = buildUsCompanyProfile(base, { sources, versions, companyProfileV2Options });
  return { ...base, ...projectUsCompanyRecordProfile(profile) };
}

function buildUsCompanyRecordIdentity(candidate, companyId, now) {
  const title = candidate.nameEn || candidate.companyName || candidate.title || candidate.publishedEntryTitle || "";
  return {
    id: companyId || candidate.usCompanyId || candidate.publishedUsCompanyId || candidate.id || "",
    title, type: "US公司", status: ENTRY_STATES.PUBLISHED,
    summary: candidate.summary || candidate.oneLinerZh || candidate.descriptionZh || candidate.oneLinerEn || candidate.sourceTitle || "",
    website: candidate.website || "", updatedAt: now,
    tags: Array.from(new Set(["US", "US雷达", ...(Array.isArray(candidate.tags) ? candidate.tags : [])])),
    usCompanyNative: true, candidateId: candidate.candidateId || candidate.id || "",
    companyName: title, nameEn: title,
    oneLinerZh: candidate.oneLinerZh || "", oneLinerEn: candidate.oneLinerEn || "",
    descriptionZh: candidate.descriptionZh || "", headquartersText: candidate.headquartersText || "",
    ceo: candidate.ceo || candidate.aiNormalization?.ceo || "",
    automationDecision: resolveCandidateDecision(candidate), confidence: candidate.confidence,
    publishedAt: candidate.publishedAt || now, ingestCompletedAt: candidate.ingestCompletedAt || now,
    createdAt: candidate.createdAt || candidate.discoveredAt || candidate.firstSeenAt || now
  };
}

function buildUsCompanyRecordFunding(candidate) {
  const cumulativeOnly = isCumulativeFundingAmount(candidate);
  return {
    fundingRound: cumulativeOnly ? "" : cleanUsCompanyOptionalValue(candidate.fundingRound),
    fundingAmount: cumulativeOnly ? "" : cleanUsCompanyOptionalValue(candidate.fundingAmount),
    fundingAmountScope: candidate.fundingAmountScope || "",
    cumulativeFundingAmount: cleanUsCompanyOptionalValue(candidate.cumulativeFundingAmount),
    fundingDate: cumulativeOnly ? "" : cleanUsCompanyOptionalValue(formatStandardTime(candidate.fundingDate)),
    investors: cumulativeOnly ? "" : cleanUsCompanyOptionalValue(candidate.investors),
    shareholders: Array.isArray(candidate.shareholders) ? candidate.shareholders : [],
    fundingEvents: Array.isArray(candidate.fundingEvents) ? candidate.fundingEvents : []
  };
}

function buildUsCompanyRecordSources(candidate) {
  return {
    sourceUrl: candidate.sourceUrl || "", sourceTitle: candidate.sourceTitle || "",
    sourceUrls: Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : [],
    sourceEvidence: Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : [],
    sourceMaterials: Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : [],
    sourceExcerpts: Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : [],
    fieldConfidence: Array.isArray(candidate.fieldConfidence) ? candidate.fieldConfidence : []
  };
}

function projectUsCompanyRecordProfile(profile) {
  return {
    fundingRound: profile.fundingRound || "",
    fundingAmount: profile.fundingAmount || "",
    fundingDate: profile.fundingDate || "",
    investors: profile.investors || "",
    equityInvestors: profile.equityInvestors || "",
    debtProviders: profile.debtProviders || "",
    otherParticipants: profile.otherParticipants || "",
    valuation: profile.valuation || "",
    useOfFunds: profile.useOfFunds || "",
    transactionQualifier: profile.transactionQualifier || "",
    companyIntro: profile.companyIntro,
    companyIntroData: profile.companyIntroData,
    sections: profile.sections,
    formattedSections: profile.formattedSections,
    fundingClaims: profile.fundingClaims,
    fundingFactsVersion: profile.fundingFactsVersion,
    fundingMigrationStatus: profile.fundingMigrationStatus,
    canonicalFundingEvents: profile.canonicalFundingEvents,
    fundingProjection: profile.fundingProjection,
    fieldEvidence: profile.fieldEvidence,
    canonicalIdentityKey: profile.canonicalIdentityKey,
    relatedCompanyIds: profile.relatedCompanyIds,
    companyIdentity: profile.companyIdentity,
    companyProfile: profile.companyProfile,
    companyProfileQuality: profile.companyProfileQuality,
    companyProfileProjection: profile.companyProfileProjection,
    timeline: profile.timeline
  };
}

function buildUsCompanyIntro(company = {}, sections = {}) {
  const lines = [
    company.oneLinerZh || company.descriptionZh || company.summary || company.oneLinerEn || "",
    company.website ? `官网：${company.website}` : "",
    company.headquartersText ? `总部/地点：${company.headquartersText}` : "",
    Array.isArray(company.founders) && company.founders.length ? `创始团队：${company.founders.join("、")}` : "",
    sections[CURRENT_FINANCING_SECTION] ? `本轮融资：${sections[CURRENT_FINANCING_SECTION]}` : "",
    sections["产品与服务"] ? `产品与服务：${firstSentence(sections["产品与服务"])}` : "",
    sections["商业模式"] ? `商业模式：${firstSentence(sections["商业模式"])}` : "",
    sections["市场与行业"] ? `市场与行业：${firstSentence(sections["市场与行业"])}` : ""
  ].filter(Boolean);
  return lines.join("\n\n");
}

function firstSentence(value = "") {
  return String(value || "").split(/[。.\n]/).map((item) => item.trim()).find(Boolean) || "";
}

module.exports = {
  buildUsCompanyProfile,
  buildUsCompanyRecord,
  buildUsCompanySections,
  buildUsCompanyIntroData,
  buildUsCompanyFormattedSections,
  buildUsCompanyFieldEvidence,
  buildUsCompanyTimeline,
  buildUsCompanyFinancingRounds,
  cleanUsCompanySections,
  filterUsCompanyDetailSections,
  isPlaceholderSectionValue,
  US_COMPANY_CORE_DETAIL_SECTIONS,
  normalizeUsFundingRoundForCompanyFormatter
};
