"use strict";

const { createWikiTextNormalizer } = require("../../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../../text/text-cleaning.js");

function createWikiLintNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

module.exports = {
  cleanPublicPageText,
  createWikiLintNormalizer
};
