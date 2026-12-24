const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");

const COMPANY_SUMMARY_SECTION_MAX_LENGTH = 300;
const MIN_PARSED_TEXT_LENGTH = 20;

function createServerTextNormalizer() {
  const wikiTextNormalizer = createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: COMPANY_SUMMARY_SECTION_MAX_LENGTH,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
  return {
    cleanPublicPageText,
    companySummarySectionMaxLength: COMPANY_SUMMARY_SECTION_MAX_LENGTH,
    minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
    wikiTextNormalizer,
    ...wikiTextNormalizer
  };
}

module.exports = {
  createServerTextNormalizer,
  MIN_PARSED_TEXT_LENGTH
};
