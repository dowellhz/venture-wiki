const { createFinancingNormalizer } = require("../normalizers/financing-normalizer.js");
const {
  matchSourceCitations,
  collapseRepeatedCitations
} = require("./citation-utils.js");
const { createWikiBaseTextNormalizer } = require("./wiki-base-text-normalizer.js");
const { createDocumentSectionNormalizer } = require("./document-section-normalizer.js");
const { isMissingInfo } = require("./missing-info-utils.js");
const { createSectionFactMatcher } = require("./section-fact-matcher.js");
const { createFinalWikiTextFormatter } = require("./final-wiki-text-formatter.js");
const { createCompanyIntroNormalizer } = require("./company-intro-normalizer.js");
const { createWikiFactTextNormalizer } = require("./wiki-fact-text-normalizer.js");
const { createWikiCompanySectionNormalizer } = require("./wiki-company-section-normalizer.js");

function createWikiTextNormalizer({
  templates,
  intakeRules,
  cleanPublicPageText,
  isWebsiteBoilerplateLine,
  stripExternalCitationNumbers
}) {
  const {
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    isDocumentHeaderLine,
    normalizeWikiText,
    stripInternalSourcePriorityNotes,
    textToPlainString,
    decodeHtmlEntitiesDeep,
    decodeHtmlEntityText,
    stripNoiseTokens
  } = createWikiBaseTextNormalizer({ stripExternalCitationNumbers });

  function readSectionValue(sections, name) {
    if (!sections || typeof sections !== "object") return "";
    if (sections[name]) return sections[name];
    return "";
  }

  const { normalizeDocumentSections } = createDocumentSectionNormalizer({
    templates,
    normalizeWikiText,
    readSectionValue
  });

  let companyIntroTools = {};
  const {
    extractSectionsFromText,
    splitFactSentences,
    matchSectionRule,
    normalizeFactSentence,
    isMetadataSentence,
    dedupeSentences,
    summarize,
    cleanText
  } = createWikiFactTextNormalizer({
    intakeRules,
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    stripInternalSourcePriorityNotes,
    normalizeWikiText,
    cleanPublicPageText,
    isCompanyIntroNoiseLine: (line) => companyIntroTools.isCompanyIntroNoiseLine?.(line) || false,
    isDocumentHeaderLine
  });

  const {
    filterSectionFacts,
    splitSectionFragments,
    sectionFragmentMatches,
    findSectionRule,
    typeSpecificMismatch
  } = createSectionFactMatcher({
    intakeRules,
    matchSectionRule,
    normalizeFactSentence,
    isMetadataSentence,
    isWebsiteBoilerplateLine,
    dedupeSentences
  });

  const financingNormalizer = createFinancingNormalizer({ splitSectionFragments });
  const {
    formatFinalWikiText,
    normalizeMarkdownTableSectionText,
    hasMarkdownTable,
    stripMarkdownTableRows
  } = createFinalWikiTextFormatter({
    normalizeWikiText,
    splitSectionFragments
  });

  companyIntroTools = createCompanyIntroNormalizer({
    intakeRules,
    cleanPublicPageText,
    stripInternalSourcePriorityNotes,
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    isDocumentHeaderLine,
    normalizeWikiText,
    matchSourceCitations,
    formatFinalWikiText,
    dedupeSentences,
    cleanText
  });

  const {
    normalizeSections,
    sanitizeSectionValue,
    enforceSectionInvariants
  } = createWikiCompanySectionNormalizer({
    templates,
    readSectionValue,
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    stripInternalSourcePriorityNotes,
    normalizeWikiText,
    textToPlainString,
    cleanPublicPageText,
    normalizeDocumentSections,
    normalizeFactSentence,
    isMetadataSentence,
    isCompanyIntroNoiseLine: companyIntroTools.isCompanyIntroNoiseLine,
    isWebsiteBoilerplateLine,
    formatFinalWikiText,
    normalizeMarkdownTableSectionText,
    hasMarkdownTable,
    stripMarkdownTableRows,
    splitSectionFragments,
    financingNormalizer
  });

  return {
    ...companyIntroTools,
    isMissingInfo,
    extractSectionsFromText,
    splitFactSentences,
    matchSectionRule,
    normalizeFactSentence,
    isMetadataSentence,
    dedupeSentences,
    summarize,
    cleanText,
    stripInternalSourcePriorityNotes,
    normalizeSections,
    sanitizeSectionValue,
    enforceSectionInvariants,
    filterSectionFacts,
    formatFinalWikiText,
    splitSectionFragments,
    sectionFragmentMatches,
    findSectionRule,
    collapseRepeatedCitations,
    typeSpecificMismatch,
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    isDocumentHeaderLine,
    normalizeWikiText,
    textToPlainString,
    decodeHtmlEntitiesDeep,
    decodeHtmlEntityText,
    stripNoiseTokens
  };
}

module.exports = { createWikiTextNormalizer };
