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
  US_COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");

function applyUsCompanyProfileProjection(record = {}, options = {}) {
  const mode = normalizeCompanyProfileV2Mode(
    options.mode,
    COMPANY_PROFILE_V2_MODES.WRITE
  );
  if (mode === COMPANY_PROFILE_V2_MODES.OFF) return { ...record };
  let companyProfile = buildCompanyProfileV2(record, {
    ...options,
    origin: options.origin || record.origin || record.companyProfile?.origin || "us_company"
  });
  const companyIdentity = buildCompanyIdentityProfile({ ...record, companyProfile });
  companyIdentity.relatedCompanyIds = buildRelatedCompanyIds(
    companyIdentity,
    options.relatedCompanies
  );
  companyProfile = {
    ...companyProfile,
    identity: {
      ...companyProfile.identity,
      canonicalIdentityKey: companyIdentity.canonicalIdentityKey,
      relatedCompanyIds: companyIdentity.relatedCompanyIds
    }
  };
  const projectionOptions = { coreSections: US_COMPANY_DETAIL_CORE_SECTIONS };
  const shadowProjection = projectCompanyProfileSections(companyProfile, record.sections, projectionOptions);
  const companyProfileQuality = applyCompanyProfileQualityIsolation(
    evaluateCompanyProfileQuality(companyProfile, shadowProjection.sections, projectionOptions),
    record.companyProfileQuality
  );
  companyProfile = {
    ...companyProfile,
    qualityWarnings: companyProfileQuality.warnings
  };
  companyProfile.sourceRevision = buildProfileSourceRevision(companyProfile);
  const projection = projectCompanyProfileSections(companyProfile, record.sections, projectionOptions);
  const companyProfileProjection = record.companyProfileProjection?.sourceRevision === projection.sourceRevision
    ? record.companyProfileProjection
    : {
        schemaVersion: 1,
        sourceRevision: projection.sourceRevision,
        projectedFields: projection.projectedFields
      };
  const projectedRecord = {
    ...record,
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
    originalRecord: record,
    projectedRecord,
    mode,
    library: "overseas",
    recordShadowDrift: options.recordShadowDrift
  });
}

module.exports = {
  applyUsCompanyProfileProjection
};
