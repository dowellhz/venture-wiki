"use strict";

const { createEntryWorkflowService } = require("../../entry/entry-workflow-service.js");
const { createWikiTextNormalizer } = require("../../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../../shared/analysis-postprocessor.js");

function createApprovalNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

function createApprovalService({ getState, setState, now }) {
  const normalizer = createApprovalNormalizer();
  return createEntryWorkflowService({
    readState: async () => getState(),
    writeState: async (next) => { setState(next); },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now,
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });
}

module.exports = {
  createApprovalNormalizer,
  createApprovalService
};
