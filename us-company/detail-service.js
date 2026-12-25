"use strict";

const { readDetailPart } = require("../shared/detail-read-retry.js");
const { projectCompanyEntryForPage } = require("../shared/entry-page-projection.js");
const { Result } = require("../shared/result.js");
const {
  buildUsCompanyProfile,
  cleanUsCompanySections: cleanUsCompanySectionsFromProfile,
  filterUsCompanyDetailSections,
  isPlaceholderSectionValue: isPlaceholderSectionValueFromProfile
} = require("./profile-builder.js");
const {
  US_COMPANY_CORE_DETAIL_SECTIONS,
  resolveUsCompanyInvestmentField
} = require("./profile-core-sections.js");
const { createFundingProjectionDriftService } = require("./funding/funding-projection-drift-service.js");
const { attachEvidenceFieldMappings } = require("../source-processing/source-processing-state.js");

function createUsCompanyDetailService({
  usCompanyStore = null,
  sourceProcessingService = null,
  fundingDriftService = createFundingProjectionDriftService()
} = {}) {
  async function readDetail(companyId = "", { page = false } = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("company id required", { status: 400 });
    if (!usCompanyStore?.readUsCompanyById) return Result.fail("US company store required", { status: 503 });
    const company = await readDetailPart(() => usCompanyStore.readUsCompanyById(id));
    if (!company) return Result.fail("US company not found", { status: 404 });
    const [{ fundingBundle, versions, sourceProcessing, referenceCode }, sources] = await Promise.all([
      readCompanyMetadata(company, page),
      readDetailPart(() => usCompanyStore.readUsCompanySources?.(company.id) ?? [])
    ]);
    const companyWithFunding = fundingBundle ? {
      ...company,
      fundingClaims: fundingBundle.claims,
      fundingFactsVersion: 1,
      canonicalFundingEvents: fundingBundle.canonicalEvents,
      fundingProjection: fundingBundle.projection
    } : company;
    const companyWithReference = referenceCode ? { ...companyWithFunding, referenceCode } : companyWithFunding;
    const fundingProjectionDrift = fundingDriftService.compare(companyWithReference);
    return {
      ok: true,
      company: companyWithReference,
      entry: buildUsCompanyEntryModel(companyWithReference, { sources, versions }),
      sources,
      sourceProcessingAttempts: attachEvidenceFieldMappings(sourceProcessing.attempts, companyWithReference.fieldEvidence),
      versions,
      fundingProjectionDrift
    };
  }

  async function readCompanyMetadata(company, page) {
    // Funding already issues three concurrent reads. Leave one default pool slot for sources.
    const fundingBundle = await readDetailPart(() => usCompanyStore.readUsCompanyFundingBundle?.(company.id) ?? null);
    const [versions, sourceProcessing, referenceCode] = await Promise.all([
      readDetailPart(() => usCompanyStore.readUsCompanyVersions?.(company.id, { limit: 20, metadataOnly: page }) ?? []),
      sourceProcessingService?.listAttempts?.({ ownerType: "us_company", ownerId: company.id }) ?? Result.ok({ attempts: [] }),
      buildReferenceCode(usCompanyStore, company)
    ]);
    return { fundingBundle, versions, sourceProcessing, referenceCode };
  }

  return { readDetail };
}

function buildUsCompanyEntryModel(company = {}, { sources = [], versions = [] } = {}) {
  const entry = buildUsCompanyProfile(company, { sources, versions, referenceCode: company.referenceCode || "" });
  return {
    ...entry,
    sections: buildUsCompanyDetailSections(entry)
  };
}

function buildUsCompanyDetailSections(entry = {}) {
  const coreSections = Object.fromEntries(US_COMPANY_CORE_DETAIL_SECTIONS.map((title) => [
    title,
    resolveUsCompanyCoreSectionValue(entry, title)
  ]));
  return {
    ...coreSections,
    ...filterUsCompanyDetailSections(entry.sections)
  };
}

function resolveUsCompanyCoreSectionValue(entry = {}, title = "") {
  const sections = entry.sections || {};
  const intro = entry.companyIntroData || {};
  const fallbacks = {
    公司简介: [intro.oneLine?.content, entry.summary],
    投资领域: [resolveUsCompanyInvestmentField(entry)],
    CEO: [intro.basicInfo?.CEO, entry.ceo],
    创始团队: [intro.foundingTeam?.content],
    商业模式: [intro.businessModel?.content],
    公司定位: [intro.positioning?.content],
    经营进展: [intro.progress?.overall, intro.progress?.content]
  };
  return [sections[title], ...(fallbacks[title] || [])]
    .map((value) => String(value || "").trim())
    .find(Boolean) || "";
}

async function buildReferenceCode(usCompanyStore, company = {}) {
  if (!company?.id) return "";
  if (typeof usCompanyStore?.readUsCompanyReferenceCode === "function") {
    return String(await usCompanyStore.readUsCompanyReferenceCode(company.id).catch(() => "") || "");
  }
  return String(company.referenceCode || company.usCompanyReferenceCode || "");
}

function projectUsCompanyDetailForPage(detail) {
  if (!detail?.ok || !detail.entry || !detail.company) return detail;
  const { id, title, nameEn, companyName, tags, candidateId, usCompanyRadar, referenceCode } = detail.company;
  // The page reads evidence from entry, and sources and versions from the response root.
  const { enrichmentModelExecution, translationProvenance, sources, versions, ...entry } = detail.entry;
  return {
    ...detail,
    company: { id, title, nameEn, companyName, tags, candidateId, usCompanyRadar, referenceCode },
    versions: detail.versions?.map(({ snapshot, diff, ...metadata }) => metadata),
    entry: projectCompanyEntryForPage(entry)
  };
}

module.exports = {
  createUsCompanyDetailService,
  projectUsCompanyDetailForPage,
  buildUsCompanyEntryModel,
  buildUsCompanyDetailSections,
  cleanUsCompanySections: cleanUsCompanySectionsFromProfile,
  isPlaceholderSectionValue: isPlaceholderSectionValueFromProfile
};
