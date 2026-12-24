"use strict";

const {
  buildCompanyProfileV2
} = require("./company-profile-model.js");
const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("./company-profile-section-contract.js");
const {
  US_COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");
const {
  hasSubstantiveSectionValue,
  projectCompanyProfileSections
} = require("./company-profile-projection-service.js");
const {
  evaluateCompanyProfileQuality
} = require("./company-profile-quality-service.js");
const {
  buildCompanyProfileShadowDrift
} = require("./company-profile-mode-service.js");
const {
  selectCompanyProfileRecords
} = require("./company-profile-record-selection-service.js");
const {
  applyCompanyProfileQualityIsolation,
  isCompanyProfileRecordIsolated,
  normalizeCompanyProfileIsolation
} = require("./company-profile-isolation-service.js");

function auditCompanyProfileRecords(records = [], {
  library = "company",
  limit = 0,
  projectRecord = null
} = {}) {
  const coreSections = companyProfileCoreSectionsForLibrary(library);
  const selected = selectRecentRecords(records, limit);
  const items = selected.map((record) => inspectCompanyProfileRecord(record, {
    library,
    projectRecord,
    coreSections
  }));
  const writeEligibleItems = items.filter((item) => !item.isolated);
  const possibleSections = items.length * coreSections.length;
  const profileFields = items.reduce((sum, item) => sum + item.profileFieldCount, 0);
  return {
    library,
    total: items.length,
    profileV2Coverage: ratioSummary(
      items.filter((item) => item.hasStoredProfileV2).length,
      items.length
    ),
    coreSectionKeyCoverage: ratioSummary(
      items.reduce((sum, item) => sum + item.currentCoreSectionKeyCount, 0),
      possibleSections
    ),
    coreSectionContentCoverage: ratioSummary(
      items.reduce((sum, item) => sum + item.currentCoreSectionContentCount, 0),
      possibleSections
    ),
    shadowCoreSectionContentCoverage: ratioSummary(
      items.reduce((sum, item) => sum + item.shadowCoreSectionContentCount, 0),
      possibleSections
    ),
    fieldEvidenceCoverage: ratioSummary(
      items.reduce((sum, item) => sum + item.evidencedProfileFieldCount, 0),
      profileFields
    ),
    identityDomainCoverage: ratioSummary(
      items.filter((item) => item.hasIdentityDomain).length,
      items.length
    ),
    fundingProjectionDriftCount: items.filter((item) => item.fundingProjectionDrift).length,
    shadowChangedCount: items.filter((item) => item.shadowChanged).length,
    unresolvedWarningCount: items.reduce((sum, item) => sum + item.unresolvedWarningCount, 0),
    qualityWarningCounts: summarizeWarningCodes(items),
    remediationIntentCount: items.reduce((sum, item) => sum + item.remediationIntentCount, 0),
    isolatedRecordCount: items.length - writeEligibleItems.length,
    isolatedItems: items.filter((item) => item.isolated).map((item) => ({
      id: item.id,
      title: item.title,
      isolation: item.isolation
    })),
    writeEligibility: buildWriteEligibility(writeEligibleItems, coreSections),
    items
  };
}

function inspectCompanyProfileRecord(record = {}, {
  library = "company",
  projectRecord = null,
  coreSections = companyProfileCoreSectionsForLibrary(library)
} = {}) {
  const currentSections = isPlainObject(record.sections) ? record.sections : {};
  const generatedAt = record.updatedAt || record.updated_at || "";
  const projectedRecord = typeof projectRecord === "function"
    ? projectRecord(record, { mode: "write", generatedAt })
    : null;
  const profile = projectedRecord?.companyProfile || buildCompanyProfileV2(record, {
    origin: library === "overseas" ? "us_company" : "company",
    generatedAt
  });
  const projectedSections = isPlainObject(projectedRecord?.sections)
    ? projectedRecord.sections
    : projectCompanyProfileSections(profile, currentSections, { coreSections }).sections;
  const quality = applyCompanyProfileQualityIsolation(
    evaluateCompanyProfileQuality(profile, projectedSections, { coreSections }),
    record.companyProfileQuality
  );
  const profileFields = collectProfileFields(profile);
  const storedFundingRevision = cleanText(record.companyProfile?.funding?.projectionRevision);
  const currentFundingRevision = cleanText(record.fundingProjection?.sourceRevision);
  const sectionProjectionChanges = coreSections.filter((section) => (
    !hasSubstantiveSectionValue(currentSections[section])
      && hasSubstantiveSectionValue(projectedSections[section])
  ));
  const hasStoredProfileV2 = Number(record.companyProfile?.schemaVersion || 0) === 2;
  const storedProfileRevision = cleanText(record.companyProfile?.sourceRevision);
  const shadowDrift = projectedRecord
    ? buildCompanyProfileShadowDrift(record, projectedRecord, { library })
    : null;
  const isolated = isCompanyProfileRecordIsolated(record);
  return {
    id: cleanText(record.id),
    title: cleanText(record.title || record.nameEn || record.companyName),
    updatedAt: cleanText(record.updatedAt || record.updated_at),
    hasStoredProfileV2,
    sourceRevision: profile.sourceRevision,
    storedProfileRevision,
    currentCoreSectionKeyCount: coreSections.filter((section) => (
      Object.prototype.hasOwnProperty.call(currentSections, section)
    )).length,
    currentCoreSectionContentCount: coreSections.filter((section) => (
      hasSubstantiveSectionValue(currentSections[section])
    )).length,
    shadowCoreSectionContentCount: coreSections.filter((section) => (
      hasSubstantiveSectionValue(projectedSections[section])
    )).length,
    missingCoreSectionKeys: coreSections.filter((section) => (
      !Object.prototype.hasOwnProperty.call(currentSections, section)
    )),
    sectionProjectionChanges,
    profileFieldCount: profileFields.length,
    evidencedProfileFieldCount: profileFields.filter((field) => field.sourceRefs.length > 0).length,
    hasIdentityDomain: Boolean(profile.identity.domain),
    fundingProjectionDrift: Boolean(
      storedFundingRevision
        && currentFundingRevision
        && storedFundingRevision !== currentFundingRevision
    ),
    unresolvedWarningCount: quality.warnings.length,
    qualityWarningCodes: quality.warnings.map((warning) => warning.code).filter(Boolean),
    remediationIntentCount: quality.remediationIntents.length,
    isolated,
    isolation: normalizeCompanyProfileIsolation(record.companyProfileQuality?.isolation),
    shadowChanged: shadowDrift
      ? shadowDrift.changed
      : !hasStoredProfileV2
        || storedProfileRevision !== profile.sourceRevision
        || sectionProjectionChanges.length > 0
  };
}

function buildWriteEligibility(items = [], coreSections = COMPANY_PROFILE_CORE_SECTIONS) {
  const possibleSections = items.length * coreSections.length;
  return {
    total: items.length,
    profileV2Coverage: ratioSummary(
      items.filter((item) => item.hasStoredProfileV2).length,
      items.length
    ),
    coreSectionKeyCoverage: ratioSummary(
      items.reduce((sum, item) => sum + item.currentCoreSectionKeyCount, 0),
      possibleSections
    ),
    shadowChangedCount: items.filter((item) => item.shadowChanged).length,
    fundingProjectionDriftCount: items.filter((item) => item.fundingProjectionDrift).length
  };
}

function collectProfileFields(profile = {}) {
  return [
    profile.leadership?.ceo,
    ...(Array.isArray(profile.leadership?.founders) ? profile.leadership.founders : []),
    profile.business?.introduction,
    profile.business?.positioning,
    profile.business?.coreBusiness,
    profile.business?.products,
    Object(profile.business).technologyProductMoat,
    profile.business?.businessModel,
    profile.business?.progress,
    profile.financials?.narrative,
    Object(profile.assessment).competitionDifferentiation,
    profile.assessment?.risks,
    profile.assessment?.opinion
  ].filter((field) => field && typeof field === "object" && cleanText(field.value));
}

function companyProfileCoreSectionsForLibrary(library = "company") {
  return library === "overseas"
    ? US_COMPANY_DETAIL_CORE_SECTIONS
    : COMPANY_PROFILE_CORE_SECTIONS;
}

function selectRecentRecords(records = [], limit = 0) {
  return selectCompanyProfileRecords(records, { limit });
}

function ratioSummary(count, total) {
  return {
    count,
    total,
    ratio: total ? Number((count / total).toFixed(4)) : 0
  };
}

function summarizeWarningCodes(items = []) {
  const counts = new Map();
  for (const item of items) {
    for (const code of item.qualityWarningCodes || []) {
      if (!code) continue;
      counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, count]) => ({ code, count }));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  auditCompanyProfileRecords,
  buildWriteEligibility,
  companyProfileCoreSectionsForLibrary,
  collectProfileFields,
  inspectCompanyProfileRecord,
  ratioSummary,
  selectRecentRecords,
  summarizeWarningCodes
};
