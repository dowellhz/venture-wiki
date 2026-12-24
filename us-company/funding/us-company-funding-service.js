"use strict";

const {
  createCompanyFundingService
} = require("../../shared-company/funding/company-funding-service.js");
const {
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION
} = require("../../shared-company/company-financing-constants.js");
const {
  formatFundingEvent,
  formatInvestorNames
} = require("../../shared-company/funding/funding-event-renderer.js");
const {
  normalizeFundingRoundForDisplay
} = require("../../shared-company/funding/funding-round-normalizer.js");

function createUsCompanyFundingService({
  reconciliationService = null,
  projectionService = null
} = {}) {
  const service = createCompanyFundingService({
    entityType: "US公司",
    projectionKind: "us_company_funding_projection",
    reconciliationService,
    projectionService,
    rejectLegacyOnly: true,
    unsupportedSchemaErrorFactory: (company) => new UnsupportedFundingSchemaError(company?.id)
  });
  return {
    build: service.build,
    apply(record = {}, options = {}) {
      return applyUsCompanyFundingSummaryProjection(service.apply(record, options));
    }
  };
}

function applyUsCompanyFundingSummaryProjection(company = {}) {
  const projection = company.fundingProjection || {};
  const current = projection.formattedSections?.[CURRENT_FINANCING_SECTION]?.rounds?.[0] || {};
  const history = projection.formattedSections?.[FINANCING_HISTORY_SECTION]?.rounds || [];
  const equityInvestors = current.equityInvestors || current.investors || "";
  const investors = formatInvestorNames(equityInvestors);
  const fundingRound = preserveEquivalentFundingRound(company.fundingRound, current.round);
  const financing = {
    ...(company.companyIntroData?.financing || {}),
    latestRound: current.round || "",
    amount: current.amount || "",
    investors,
    rounds: history,
    content: history.length ? formatFundingEvent(current) : "",
    sourceRevision: projection.sourceRevision || ""
  };
  return {
    ...company,
    fundingDate: current.date || "",
    fundingRound,
    fundingAmount: current.amount || "",
    investors,
    equityInvestors,
    debtProviders: current.debtProviders || "",
    otherParticipants: current.otherParticipants || "",
    valuation: current.valuation || "",
    useOfFunds: current.useOfFunds || "",
    transactionQualifier: current.transactionQualifier || "",
    companyIntroData: {
      ...(company.companyIntroData || {}),
      financing
    }
  };
}

function preserveEquivalentFundingRound(existing = "", projected = "") {
  const current = String(projected || "").trim();
  const previous = String(existing || "").trim();
  if (!current || !previous) return current;
  return normalizeFundingRoundForDisplay(previous) === normalizeFundingRoundForDisplay(current)
    ? previous
    : current;
}

class UnsupportedFundingSchemaError extends Error {
  constructor(companyId = "") {
    super(`US company ${companyId || "record"} contains legacy financing display data without v3 funding facts`);
    this.name = "UnsupportedFundingSchemaError";
    this.code = "US_FUNDING_SCHEMA_UNSUPPORTED";
  }
}

module.exports = {
  UnsupportedFundingSchemaError,
  applyUsCompanyFundingSummaryProjection,
  createUsCompanyFundingService,
  preserveEquivalentFundingRound
};
