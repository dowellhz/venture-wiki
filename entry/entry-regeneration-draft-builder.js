"use strict";

const { buildCanonicalCompanyIntro } = require("../company/entry-integration-public.js");
const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const {
  resetCompanyFundingProjectionState
} = require("../company/entry-integration-public.js");
const { buildFormattedSections } = require("../company/entry-integration-public.js");
const {
  FINANCIAL_SECTION,
  financialDataToMarkdownText
} = require("../company/entry-integration-public.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  financingDataToMarkdownText
} = require("../company/entry-integration-public.js");
const { canonicalizeCompanyEntry } = require("../company/entry-integration-public.js");
const {
  mergeProspectusSections,
  buildProspectusSectionPatch
} = require("./entry-regeneration-evidence-service.js");

function createEntryRegenerationDraftBuilder({
  selectSectionsForAnalysis,
  buildSafeRegenerationSummary,
  normalizeCompanyIntroText,
  normalizeWikiText,
  ensureDetailedCompanyIntro,
  looksLikeCompanyIntroTemplateDump,
  buildSafeCompanySummarySection,
  companyEvidenceService,
  companyProfileV2Options = {}
} = {}) {
  function buildRegenerationDraftData({ entry, type, analysis, materialText, sources }) {
    const selectedSections = mergeProspectusSections(
      selectSectionsForAnalysis(type, analysis, materialText),
      type === "公司" ? buildProspectusSectionPatch(sources) : {}
    );
    const summary = buildSafeRegenerationSummary({ entry, analysis, selectedSections });
    const canonicalIntro = type === "公司"
      ? buildCanonicalCompanyIntro({
          title: entry.title,
          summary,
          companyIntro: analysis.companyIntro,
          companyIntroData: analysis.companyIntroData,
          sections: selectedSections,
          normalizeCompanyIntroText,
          normalizeWikiText,
          preferSections: true
        })
      : { companyIntroData: {}, companyIntro: "" };
    const generatedCompanyIntro = normalizeWikiText(
      canonicalIntro.companyIntro || ensureDetailedCompanyIntro(analysis.companyIntro, materialText, entry.title, type, summary),
      { keepParagraphs: true }
    );
    const safeCompanyIntroData = looksLikeCompanyIntroTemplateDump(generatedCompanyIntro) ? {} : canonicalIntro.companyIntroData;
    let companyIntro = generatedCompanyIntro;
    if (type === "公司") {
      selectedSections.公司简介 = buildSafeCompanySummarySection({
        current: selectedSections.公司简介,
        companyIntro: generatedCompanyIntro,
        summary,
        sections: selectedSections
      });
      companyIntro = selectedSections.公司简介 || summary || "";
    }
    const canonicalizedDraft = type === "公司"
      ? canonicalizeCompanyEntry({
          title: entry.title,
          type,
          summary,
          companyIntro,
          companyIntroData: safeCompanyIntroData,
          sections: selectedSections,
          fieldEvidence: analysis.fieldEvidence || []
        }, { sources })
      : null;
    const finalSummary = canonicalizedDraft?.entry?.summary || summary;
    let finalSections = { ...(canonicalizedDraft?.entry?.sections || selectedSections) };
    let finalCompanyIntroData = canonicalizedDraft?.entry?.companyIntroData || safeCompanyIntroData;
    const finalCompanyIntro = type === "公司"
      ? (finalSections.公司简介 || finalSummary || companyIntro)
      : companyIntro;
    let formattedSections = buildFormattedSections(finalSections, analysis.formattedSections, {
      companyIntroData: finalCompanyIntroData,
      title: entry.title
    });
    syncStructuredTableSections(finalSections, formattedSections);
    let profiledRecord = null;
    if (type === "公司") {
      const initialProfiled = applyCompanyProfileProjection({
        ...resetCompanyFundingProjectionState(entry),
        type,
        summary: finalSummary,
        companyIntro: finalCompanyIntro,
        companyIntroData: finalCompanyIntroData,
        sections: finalSections,
        formattedSections,
        fieldEvidence: analysis.fieldEvidence || []
      }, companyProfileV2Options);
      finalSections = initialProfiled.sections;
      formattedSections = initialProfiled.formattedSections;
      finalCompanyIntroData = initialProfiled.companyIntroData || finalCompanyIntroData;
      profiledRecord = initialProfiled;
      syncStructuredTableSections(finalSections, formattedSections);
    }
    const canonicalizedFieldEvidence = canonicalizedDraft?.entry?.fieldEvidence;
    let fieldEvidence = [];
    if (Array.isArray(canonicalizedFieldEvidence) && canonicalizedFieldEvidence.length) {
      fieldEvidence = canonicalizedFieldEvidence;
    } else if (Array.isArray(analysis.fieldEvidence) && analysis.fieldEvidence.length) {
      fieldEvidence = analysis.fieldEvidence;
    } else if (companyEvidenceService?.buildFieldEvidence && type === "公司") {
      fieldEvidence = companyEvidenceService.buildFieldEvidence({
        title: entry.title,
        type,
        summary: finalSummary,
        companyIntro: finalCompanyIntro,
        companyIntroData: finalCompanyIntroData,
        sections: finalSections
      }, sources);
    }
    const profiledDraft = type === "公司"
      ? applyCompanyProfileProjection({
          ...(profiledRecord || resetCompanyFundingProjectionState(entry)),
          type,
          summary: finalSummary,
          companyIntro: finalCompanyIntro,
          companyIntroData: finalCompanyIntroData,
          sections: finalSections,
          formattedSections,
          fieldEvidence
        }, companyProfileV2Options)
      : null;
    if (profiledDraft) {
      finalSections = profiledDraft.sections;
      formattedSections = profiledDraft.formattedSections;
      finalCompanyIntroData = profiledDraft.companyIntroData || finalCompanyIntroData;
      syncStructuredTableSections(finalSections, formattedSections);
    }
    return {
      summary: finalSummary,
      selectedSections: finalSections,
      companyIntro: finalCompanyIntro,
      companyIntroData: finalCompanyIntroData,
      companyProfile: profiledDraft?.companyProfile || null,
      companyProfileQuality: profiledDraft?.companyProfileQuality || null,
      fieldEvidence,
      formattedSections
    };
  }

  return {
    buildRegenerationDraftData
  };
}

function syncStructuredTableSections(sections = {}, formattedSections = {}) {
  const financialText = formattedSections[FINANCIAL_SECTION]
    ? financialDataToMarkdownText(formattedSections[FINANCIAL_SECTION])
    : "";
  if (financialText) sections[FINANCIAL_SECTION] = financialText;
  for (const section of [FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]) {
    const text = formattedSections[section]
      ? financingDataToMarkdownText(formattedSections[section], { section })
      : "";
    if (text) sections[section] = text;
  }
  return sections;
}

module.exports = {
  createEntryRegenerationDraftBuilder
};
