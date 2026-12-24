"use strict";

const { normalizeWhitespace } = require("./company-evidence-field-collector.js");
const {
  classifyCompanyEvidenceSource,
  firstPageUrl
} = require("./company-evidence-source-trust.js");

function normalizeSourceTexts(sources = []) {
  return (Array.isArray(sources) ? sources : [])
    .flatMap((source) => {
      const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
      const sourceTrust = classifyCompanyEvidenceSource(source);
      const pageTexts = publicPages
        .filter(isAcceptedEntityPage)
        .map((page) => normalizePageSourceText(source, page))
        .filter((item) => item?.text);
      const hasIdentityReview = publicPages.some((page) => page?.entityRelevance?.decision)
        || (Array.isArray(source.sourceIdentityDecisions) && source.sourceIdentityDecisions.length > 0);
      const aggregateText = normalizeWhitespace([
        source.uploadedText,
        !hasIdentityReview ? source.parsedText : "",
        !hasIdentityReview ? source.extractedMarkdown : "",
        !hasIdentityReview ? source.summary : ""
      ].filter(Boolean).join("\n\n"));
      const aggregate = aggregateText ? [{
        sourceId: source.id || "",
        sourceTitle: source.title || source.id || "",
        sourcePath: source.archivePath || source.path || source.originalPath || "",
        sourceTrust,
        url: source.url || firstPageUrl(source),
        text: aggregateText
      }] : [];
      return [...pageTexts, ...aggregate];
    })
    .filter((source) => source.text);
}

function normalizePageSourceText(source = {}, page = {}) {
  const text = normalizeWhitespace([
    page.title,
    page.rawText,
    page.rawMarkdown,
    page.text,
    page.markdown
  ].filter(Boolean).join("\n\n"));
  return {
    sourceId: source.id || "",
    sourceTitle: page.title || source.title || source.id || "",
    sourcePath: page.url || source.archivePath || source.path || source.originalPath || "",
    sourceTrust: classifyCompanyEvidenceSource({
      ...source,
      title: page.title || source.title,
      url: page.url || source.url
    }),
    url: page.url || source.url || "",
    text
  };
}

function isAcceptedEntityPage(page = {}) {
  const decision = String(page?.entityRelevance?.decision || "").trim();
  const body = String(page.rawText || page.rawMarkdown || page.text || page.markdown || "").trim();
  if (!body) return false;
  return !decision || (
    decision === "accepted"
    && (!page.entityRelevance.evidenceState || page.entityRelevance.evidenceState === "accepted_evidence")
  );
}

module.exports = {
  isAcceptedEntityPage,
  normalizePageSourceText,
  normalizeSourceTexts
};
