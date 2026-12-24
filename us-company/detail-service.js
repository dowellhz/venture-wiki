"use strict";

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
  async function readDetail(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("company id required", { status: 400 });
    if (!usCompanyStore?.readUsCompanyById) return Result.fail("US company store required", { status: 503 });
    const company = await usCompanyStore.readUsCompanyById(id);
    if (!company) return Result.fail("US company not found", { status: 404 });
    const fundingBundle = typeof usCompanyStore.readUsCompanyFundingBundle === "function"
      ? await usCompanyStore.readUsCompanyFundingBundle(company.id)
      : null;
    const companyWithFunding = fundingBundle ? {
      ...company,
      fundingClaims: fundingBundle.claims,
      fundingFactsVersion: 1,
      canonicalFundingEvents: fundingBundle.canonicalEvents,
      fundingProjection: fundingBundle.projection
    } : company;
    const sources = typeof usCompanyStore.readUsCompanySources === "function"
      ? await usCompanyStore.readUsCompanySources(company.id)
      : [];
    const versions = typeof usCompanyStore.readUsCompanyVersions === "function"
      ? await usCompanyStore.readUsCompanyVersions(company.id, { limit: 20 })
      : [];
    const sourceProcessing = sourceProcessingService?.listAttempts
      ? await sourceProcessingService.listAttempts({ ownerType: "us_company", ownerId: company.id })
      : Result.ok({ attempts: [] });
    const referenceCode = await buildReferenceCode(usCompanyStore, companyWithFunding);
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
  if (!usCompanyStore?.readUsCompanyRecords) return "";
  const records = await usCompanyStore.readUsCompanyRecords().catch(() => []);
  const entries = (records || [])
    .filter((item) => item?.id)
    .slice()
    .sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))
      || String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN"));
  const index = entries.findIndex((item) => String(item.id || "") === String(company.id || ""));
  return index >= 0 ? `US${String(index + 1).padStart(3, "0")}` : "";
}

module.exports = {
  createUsCompanyDetailService,
  buildUsCompanyEntryModel,
  buildUsCompanyDetailSections,
  cleanUsCompanySections: cleanUsCompanySectionsFromProfile,
  isPlaceholderSectionValue: isPlaceholderSectionValueFromProfile
};
