"use strict";

const {
  dedupeSourceRefs
} = require("../../shared/fact-claim-model.js");
const {
  createCanonicalFundingEventService
} = require("./canonical-funding-event-service.js");
const {
  FUNDING_PARTICIPANT_FIELDS,
  fundingClaimsFromCompanyIntro,
  fundingClaimsFromEvents
} = require("./funding-claim-model.js");
const {
  createFundingProjectionService
} = require("./funding-projection-service.js");
const {
  normalizeInvestorEntities
} = require("./investor-entity-normalizer.js");

function createCompanyFundingService({
  entityType = "公司",
  projectionKind = "company_funding_projection",
  reconciliationService = null,
  projectionService = null,
  rejectLegacyOnly = false,
  unsupportedSchemaErrorFactory = (record) => new UnsupportedFundingSchemaError(record?.id)
} = {}) {
  const reconciler = reconciliationService || createCanonicalFundingEventService();
  const projector = projectionService || createFundingProjectionService({ kind: projectionKind });

  function build(record = {}, {
    importCompanyIntro = true,
    importFundingEvents = true
  } = {}) {
    const authoritativeClaims = Number(record.fundingFactsVersion || 0) >= 1
      && Array.isArray(record.fundingClaims);
    const importedClaims = dedupeClaims([
      ...(importFundingEvents ? fundingClaimsFromEvents(record, { entityType }) : []),
      ...(importCompanyIntro ? fundingClaimsFromCompanyIntro(record, { entityType }) : [])
    ]);
    const claims = authoritativeClaims
      ? dedupeClaims([
          ...normalizeAuthoritativeClaims(record.fundingClaims),
          ...importedClaims
        ])
      : importedClaims;
    if (rejectLegacyOnly && !authoritativeClaims && !claims.length && hasLegacyFinancingContent(record)) {
      throw unsupportedSchemaErrorFactory(record);
    }
    const canonicalEvents = reconciler.reconcile(claims);
    const projection = projector.project(canonicalEvents);
    return { claims, canonicalEvents, projection };
  }

  function apply(record = {}, {
    preserveLegacyIfEmpty = false,
    importCompanyIntro = true,
    importFundingEvents = true
  } = {}) {
    const bundle = build(record, { importCompanyIntro, importFundingEvents });
    const projection = record.fundingProjection?.sourceRevision === bundle.projection.sourceRevision
      ? record.fundingProjection
      : bundle.projection;
    const nextSections = { ...(record.sections || {}) };
    const nextFormatted = { ...(record.formattedSections || {}) };
    for (const section of ["本轮融资", "融资历史"]) {
      if (projection.sections[section]) {
        nextSections[section] = projection.sections[section];
      } else if (!preserveLegacyIfEmpty) {
        nextSections[section] = "";
      }
      if (projection.formattedSections[section]) {
        nextFormatted[section] = projection.formattedSections[section];
      } else if (!preserveLegacyIfEmpty) {
        delete nextFormatted[section];
      }
    }
    return {
      ...record,
      fundingClaims: bundle.claims,
      fundingFactsVersion: 1,
      fundingMigrationStatus: "canonical",
      canonicalFundingEvents: bundle.canonicalEvents,
      fundingProjection: projection,
      sections: nextSections,
      formattedSections: nextFormatted
    };
  }

  return { apply, build };
}

class UnsupportedFundingSchemaError extends Error {
  constructor(recordId = "") {
    super(`Company ${recordId || "record"} contains legacy financing display data without canonical funding facts`);
    this.name = "UnsupportedFundingSchemaError";
    this.code = "COMPANY_FUNDING_SCHEMA_UNSUPPORTED";
  }
}

function normalizeAuthoritativeClaims(claims = []) {
  return (Array.isArray(claims) ? claims : []).map((claim) => {
    if (claim?.fieldKey === "investors") {
      return { ...claim, value: normalizeInvestorEntities(claim.value) };
    }
    if (!FUNDING_PARTICIPANT_FIELDS.includes(claim?.fieldKey)) return claim;
    return {
      ...claim,
      value: normalizeInvestorEntities(claim.value, {
        financingRole: participantRoleForField(claim.fieldKey)
      })
    };
  });
}

function participantRoleForField(fieldKey) {
  if (fieldKey === "equityInvestors") return "equity_investor";
  if (fieldKey === "debtProviders") return "debt_provider";
  return "other";
}

function dedupeClaims(claims = []) {
  const byId = new Map();
  for (const claim of Array.isArray(claims) ? claims : []) {
    if (!claim?.id) continue;
    const existing = byId.get(claim.id);
    if (!existing) {
      byId.set(claim.id, claim);
      continue;
    }
    byId.set(claim.id, {
      ...claim,
      ...existing,
      sourceRefs: dedupeSourceRefs([
        ...(Array.isArray(existing.sourceRefs) ? existing.sourceRefs : []),
        ...(Array.isArray(claim.sourceRefs) ? claim.sourceRefs : [])
      ])
    });
  }
  return Array.from(byId.values());
}

function hasLegacyFinancingContent(record = {}) {
  return [
    record.sections?.["本轮融资"],
    record.sections?.["融资历史"],
    record.formattedSections?.["本轮融资"],
    record.formattedSections?.["融资历史"]
  ].some((value) => (
    typeof value === "object"
      ? Object.keys(value || {}).length > 0
      : String(value || "").trim()
  ));
}

module.exports = {
  UnsupportedFundingSchemaError,
  createCompanyFundingService,
  dedupeClaims,
  hasLegacyFinancingContent
};
