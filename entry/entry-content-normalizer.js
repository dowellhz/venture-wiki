const { buildCanonicalCompanyIntro } = require("../company/entry-integration-public.js");
const { repairCompanySectionIntegrity, preserveValidatedSectionClears } = require("../quality/public.js");
const { stripSourceCitations } = require("../text/citation-utils.js");
const {
  looksLikeCompanyWebsiteTitleChain
} = require("../shared-company/company-summary-quality.js");

function createEntryContentNormalizer({
  normalizeWikiText,
  normalizeCompanyIntroText,
  normalizeSections,
  syncCompanyIntroSection,
  syncCompanySectionsFromIntroData
}) {
  const syncStructuredCompanySections = typeof syncCompanySectionsFromIntroData === "function"
    ? syncCompanySectionsFromIntroData
    : preserveCompanySections;

  function normalizeCompanyDraftContent({ title, type, summary, companyIntro, companyIntroData, sections, clearedSections }) {
    if (type !== "公司") {
      const normalizedSummary = stripSourceCitations(normalizeText(summary, { singleLine: true }), " ");
      const cleanCompanyIntro = stripSourceCitations(companyIntro || normalizedSummary, " ");
      const cleanSections = stripSectionSourceCitations(sections || {});
      const intro = stripSourceCitations(normalizeWikiText
        ? normalizeWikiText(cleanCompanyIntro, { keepParagraphs: true })
        : String(cleanCompanyIntro || "").trim(), " ");
      const normalizedSections = stripSectionSourceCitations(normalizeSections ? normalizeSections(type, cleanSections) : cleanSections);
      return {
        summary: normalizedSummary,
        companyIntro: intro || normalizedSummary,
        companyIntroData: {},
        sections: syncCompanyIntroSection ? syncCompanyIntroSection(type, normalizedSections, intro || normalizedSummary) : normalizedSections
      };
    }

    const companyName = companyIntroData?.basicInfo?.公司名称 || companyIntroData?.basicInfo?.companyName || "";
    const normalizedSummary = cleanCompanyOneLine(summary, { title, companyName });
    const structuredOneLine = cleanCompanyOneLine(companyIntroData?.oneLine?.content || "", { title, companyName });
    const cleanCompanyIntro = stripSourceCitations(companyIntro || normalizedSummary || structuredOneLine, " ");
    const cleanSections = cleanCompanySections(sections || {}, { title, companyName });
    if (structuredOneLine && (!cleanSections.公司简介 || looksLikeWebsiteTitleChain(cleanSections.公司简介, { title, companyName }))) {
      cleanSections.公司简介 = structuredOneLine;
    }
    const canonicalIntro = buildCanonicalCompanyIntro({
      title,
      summary: normalizedSummary || structuredOneLine,
      companyIntro: cleanCompanyIntro,
      companyIntroData,
      sections: cleanSections,
      normalizeCompanyIntroText,
      normalizeWikiText,
      preferSections: true
    });
    const canonicalOneLine = cleanCompanyOneLine(canonicalIntro.companyIntroData?.oneLine?.content || "", { title, companyName });
    const finalSummary = normalizedSummary || structuredOneLine || canonicalOneLine;
    const syncedSections = syncStructuredCompanySections(cleanSections, canonicalIntro.companyIntroData, {
      sourceText: [companyIntro, canonicalIntro.companyIntro].filter(Boolean).join("\n\n")
    });
    const normalizedSections = stripSectionSourceCitations(normalizeSections ? normalizeSections(type, syncedSections) : syncedSections);
    const repairedSections = repairCompanySectionIntegrity({
      type,
      sections: normalizedSections,
      companyIntro: [companyIntro, canonicalIntro.companyIntro, finalSummary].filter(Boolean).join("\n\n")
    });
    const finalSections = { ...repairedSections };
    if (finalSummary && (!finalSections.公司简介 || looksLikeWebsiteTitleChain(finalSections.公司简介, { title, companyName }))) {
      finalSections.公司简介 = finalSummary;
    }
    return preserveValidatedSectionClears({
      summary: finalSummary,
      companyIntro: canonicalIntro.companyIntro || finalSummary,
      companyIntroData: canonicalIntro.companyIntroData,
      sections: syncCompanyIntroSection ? syncCompanyIntroSection(type, finalSections, canonicalIntro.companyIntro || finalSummary) : finalSections
    }, { sections, clearedSections });
  }

  function stripSectionSourceCitations(sections = {}) {
    return Object.fromEntries(Object.entries(sections || {}).map(([key, value]) => [key, stripSourceCitations(value, " ")]));
  }

  function cleanCompanySections(sections = {}, options = {}) {
    const stripped = stripSectionSourceCitations(sections || {});
    if (Object.prototype.hasOwnProperty.call(stripped, "公司简介")) {
      const cleanIntro = cleanCompanyOneLine(stripped.公司简介, options);
      if (cleanIntro) stripped.公司简介 = cleanIntro;
    }
    return stripped;
  }

  function cleanCompanyOneLine(value = "", options = {}) {
    const text = stripSourceCitations(normalizeText(value, { singleLine: true }), " ");
    const cleaned = stripWebsiteTitlePrefix(text, options);
    return looksLikeWebsiteTitleChain(cleaned, options) ? "" : cleaned;
  }

  function stripWebsiteTitlePrefix(value = "", { title = "", companyName = "" } = {}) {
    const text = normalizeText(value, { singleLine: true });
    if (!text) return "";
    const legalName = String(companyName || "").trim();
    if (legalName) {
      const index = text.lastIndexOf(legalName);
      const prefix = index > 0 ? text.slice(0, index) : "";
      if (index > 0 && index < 180 && looksLikeWebsiteTitleChain(prefix, { title, companyName })) {
        return text.slice(index).trim();
      }
    }
    if (looksLikeWebsiteTitleChain(text, { title, companyName })) {
      const stripped = text.replace(/^[^。！？!?；;\n]{0,180}(?:官网|官方网站|企业官网|公司官网|有限公司官网)\s+/, "").trim();
      if (stripped && stripped !== text) return stripped;
    }
    return text;
  }

  function looksLikeWebsiteTitleChain(value = "", { title = "", companyName = "" } = {}) {
    return looksLikeCompanyWebsiteTitleChain(
      normalizeText(value, { singleLine: true }),
      { title, companyName }
    );
  }

  function normalizeText(value = "", options = {}) {
    return normalizeWikiText ? normalizeWikiText(value || "", options) : String(value || "").trim();
  }

  return { normalizeCompanyDraftContent };
}

function preserveCompanySections(sections = {}) {
  return { ...sections };
}

module.exports = { createEntryContentNormalizer };
