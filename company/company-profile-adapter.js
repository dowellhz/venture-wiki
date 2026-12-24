"use strict";

const {
  buildCompanyProfileV2,
  buildProfileSourceRevision
} = require("../shared-company/company-profile-model.js");
const {
  evaluateCompanyProfileQuality
} = require("../shared-company/company-profile-quality-service.js");
const {
  projectCompanyProfileSections
} = require("../shared-company/company-profile-projection-service.js");
const {
  applyCompanyFundingFacts
} = require("./company-funding-adapter.js");
const {
  buildCompanyIdentityProfile,
  buildRelatedCompanyIds
} = require("../shared-company/company-identity-profile.js");
const {
  COMPANY_PROFILE_V2_MODES,
  applyCompanyProfileMode,
  normalizeCompanyProfileV2Mode
} = require("../shared-company/company-profile-mode-service.js");
const {
  applyCompanyProfileQualityIsolation
} = require("../shared-company/company-profile-isolation-service.js");
const {
  DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");

function applyCompanyProfileProjection(record = {}, options = {}) {
  if (record?.type && record.type !== "公司") return { ...record };
  const fundedRecord = applyCompanyFundingFacts(record, {
    generatedAt: options.generatedAt || record.updatedAt || record.updated_at || ""
  });
  const mode = normalizeCompanyProfileV2Mode(
    options.mode,
    COMPANY_PROFILE_V2_MODES.WRITE
  );
  if (mode === COMPANY_PROFILE_V2_MODES.OFF) return fundedRecord;
  let companyProfile = buildCompanyProfileV2(fundedRecord, {
    ...options,
    origin: options.origin || fundedRecord.origin || "company"
  });
  const companyIdentity = buildCompanyIdentityProfile({ ...fundedRecord, companyProfile });
  companyIdentity.relatedCompanyIds = buildRelatedCompanyIds(
    companyIdentity,
    options.relatedCompanies
  );
  companyProfile = applyIdentityToProfile(companyProfile, companyIdentity);
  const projectionOptions = { coreSections: DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS };
  const shadowProjection = projectCompanyProfileSections(companyProfile, fundedRecord.sections, projectionOptions);
  const companyProfileQuality = applyCompanyProfileQualityIsolation(
    evaluateCompanyProfileQuality(companyProfile, shadowProjection.sections, projectionOptions),
    fundedRecord.companyProfileQuality
  );
  companyProfile = {
    ...companyProfile,
    qualityWarnings: companyProfileQuality.warnings
  };
  companyProfile.sourceRevision = buildProfileSourceRevision(companyProfile);
  const projection = projectCompanyProfileSections(companyProfile, fundedRecord.sections, projectionOptions);
  const companyProfileProjection = fundedRecord.companyProfileProjection?.sourceRevision === projection.sourceRevision
    ? fundedRecord.companyProfileProjection
    : {
        schemaVersion: 1,
        sourceRevision: projection.sourceRevision,
        projectedFields: projection.projectedFields
      };
  const projectedRecord = {
    ...fundedRecord,
    sections: projection.sections,
    canonicalIdentityKey: companyIdentity.canonicalIdentityKey,
    relatedCompanyIds: companyIdentity.relatedCompanyIds,
    companyIdentity,
    companyProfile,
    companyProfileQuality: {
      ...companyProfileQuality,
      sourceRevision: projection.sourceRevision
    },
    companyProfileProjection
  };
  return applyCompanyProfileMode({
    originalRecord: fundedRecord,
    projectedRecord,
    mode,
    library: "company",
    recordShadowDrift: options.recordShadowDrift
  });
}

function applyIdentityToProfile(companyProfile = {}, companyIdentity = {}) {
  return {
    ...companyProfile,
    identity: {
      ...companyProfile.identity,
      canonicalIdentityKey: companyIdentity.canonicalIdentityKey,
      relatedCompanyIds: companyIdentity.relatedCompanyIds
    }
  };
}

module.exports = {
  applyCompanyProfileProjection
};
