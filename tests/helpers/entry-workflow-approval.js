"use strict";

const { createEntryWorkflowService } = require("../../entry/entry-workflow-service.js");
const { createWikiTextNormalizer } = require("../../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../../shared/analysis-postprocessor.js");

function createApprovalWorkflowService({ readState, writeState, appendAuditEvent = async () => {} }) {
  const normalizer = createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
  return createEntryWorkflowService({
    readState,
    writeState,
    appendAuditEvent,
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-25T00:00:00.000Z",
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

module.exports = { createApprovalWorkflowService };
