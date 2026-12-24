"use strict";

const { templates } = require("../../shared/shared-config.js");
const { isPlaceholderOnlyText, stripMissingInfoText } = require("../../shared/no-evidence-text.js");

const COMPANY_SECTIONS = Object.freeze([...(templates?.公司 || [])]);

function computeCompanyCompletenessScore({ draft = {}, sources = [] } = {}) {
  const summary = usefulText(draft.summary);
  const companyIntro = usefulText(draft.companyIntro || draft.sections?.公司简介);
  const oneLine = usefulText(draft.companyIntroData?.oneLine?.content);
  const sectionValues = COMPANY_SECTIONS.map((name) => usefulText(
    name === "公司简介" ? (draft.sections?.[name] || companyIntro) : draft.sections?.[name]
  ));
  const coveredSections = sectionValues.filter(Boolean).length;
  const fieldEvidence = Array.isArray(draft.fieldEvidence) ? draft.fieldEvidence : [];
  const verifiedEvidence = fieldEvidence.filter((item) => item?.status === "verified").length;
  const evidenceRatio = fieldEvidence.length ? verifiedEvidence / fieldEvidence.length : 0;
  const evidenceDocuments = countEvidenceDocuments(sources);
  const contentLength = summary.length + companyIntro.length + sectionValues
    .slice(1)
    .reduce((sum, value) => sum + value.length, 0);

  const components = {
    baseline: 24,
    definition: (summary.length >= 20 ? 6 : 0) + ((oneLine || companyIntro).length >= 40 ? 6 : 0),
    sectionCoverage: ratioPoints(coveredSections, COMPANY_SECTIONS.length, 28),
    verifiedEvidence: ratioPoints(Math.min(verifiedEvidence, 8), 8, 16),
    evidenceRatio: Math.round(evidenceRatio * 8),
    sourceCoverage: ratioPoints(Math.min(evidenceDocuments, 3), 3, 6),
    contentDepth: ratioPoints(Math.min(contentLength, 2000), 2000, 6)
  };
  const score = Math.max(0, Math.min(100, Object.values(components).reduce((sum, value) => sum + value, 0)));
  return {
    score,
    components,
    metrics: {
      coveredSections,
      totalSections: COMPANY_SECTIONS.length,
      verifiedEvidence,
      totalEvidence: fieldEvidence.length,
      evidenceDocuments,
      contentLength
    }
  };
}

function usefulText(value) {
  const text = stripMissingInfoText(value).replace(/\s+/g, " ").trim();
  if (!text || isPlaceholderOnlyText(text)) return "";
  return text;
}

function countEvidenceDocuments(sources = []) {
  return (Array.isArray(sources) ? sources : []).reduce((count, source) => {
    const sourceBody = usefulText(source?.parsedText || source?.extractedMarkdown || source?.summary);
    const pageBodies = (Array.isArray(source?.publicPages) ? source.publicPages : [])
      .filter((page) => usefulText(page?.rawText || page?.rawMarkdown || page?.searchSummary));
    return count + (sourceBody ? 1 : 0) + pageBodies.length;
  }, 0);
}

function ratioPoints(value, total, maxPoints) {
  if (!total || !maxPoints) return 0;
  return Math.round(Math.max(0, Math.min(1, Number(value || 0) / total)) * maxPoints);
}

module.exports = {
  COMPANY_SECTIONS,
  computeCompanyCompletenessScore
};
