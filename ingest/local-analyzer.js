const { buildFormattedSections } = require("../company/public.js");
const { FINANCIAL_SECTION, financialDataToMarkdownText } = require("../company/public.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  financingDataToMarkdownText
} = require("../company/public.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const { buildCanonicalCompanyIntro } = require("../company/public.js");
const { normalizeCompanyTaxonomy } = require("../company/public.js");
const { normalizeType, inferType, inferTitle, buildSections } = require("./entry-inference.js");
const { syncCompanySectionsFromIntroData } = require("../company/public.js");

function buildModelMaterialInput(text, { cleanPublicPageText, normalizeWikiText, minParsedTextLength, intakeRules }) {
  const cleaned = cleanPublicPageText(normalizeWikiText(text, { keepParagraphs: true }));
  const fallback = normalizeWikiText(text, { keepParagraphs: true });
  const value = cleaned.length >= minParsedTextLength ? cleaned : fallback;
  return value.slice(0, intakeRules.maxModelInputLength);
}

function analyzeMaterialLocally(material, deps) {
  const { investmentFieldTaxonomy, normalizer } = deps;
  const { summarize, cleanText, ensureDetailedCompanyIntro } = normalizer;
  const type = inferType(`${material.title}\n${material.text}`);
  const title = inferTitle(material.text, material.title, type, 0);
  const taxonomy = normalizeCompanyTaxonomy(material.companyTaxonomy).length ? normalizeCompanyTaxonomy(material.companyTaxonomy) : investmentFieldTaxonomy;
  return normalizeAnalysisResult({
    title,
    type,
    summary: summarize(material.text),
    companyIntro: ensureDetailedCompanyIntro("", material.text, title, type, summarize(material.text)),
    cleanedText: cleanText(material.text),
    sections: buildSections(type, material.text, { ...deps, investmentFieldTaxonomy: taxonomy }),
    confidence: material.text ? "0.78" : "0.42",
    engine: "local"
  }, deps);
}

function normalizeAnalysisResult(result, deps) {
  const { templates, normalizer } = deps;
  const { normalizeWikiText, stripSourceMetadata, normalizeCompanyIntroText, cleanText, normalizeSections } = normalizer;
  const type = normalizeType(result.type, templates) || "内部项目";
  const title = normalizeWikiText(result.title || "", { singleLine: true });
  const normalizedIntroText = normalizeCompanyIntroText(result.companyIntro || "", result.title || "");
  const rawSections = result.sections && typeof result.sections === "object" ? result.sections : {};
  const canonicalIntro = type === "公司"
    ? buildCanonicalCompanyIntro({
        title,
        summary: result.summary || "",
        companyIntro: normalizedIntroText,
        companyIntroData: result.companyIntroData,
        sections: rawSections,
        normalizeCompanyIntroText
      })
    : { companyIntroData: {}, companyIntro: normalizedIntroText };
  const sectionsForNormalize = type === "公司"
    ? syncCompanySectionsFromIntroData(rawSections, canonicalIntro.companyIntroData, { ...deps, title, sourceText: result.cleanedText || result.companyIntro || "" })
    : rawSections;
  const normalizedSections = normalizeSections(type, sectionsForNormalize);
  const formattedSections = buildFormattedSections(normalizedSections, result.formattedSections, {
    companyIntroData: canonicalIntro.companyIntroData,
    title
  });
  if (formattedSections?.[FINANCIAL_SECTION]) {
    const financialText = financialDataToMarkdownText(formattedSections[FINANCIAL_SECTION]);
    if (financialText) normalizedSections[FINANCIAL_SECTION] = financialText;
  }
  for (const section of [FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]) {
    if (!formattedSections?.[section]) continue;
    const financingText = financingDataToMarkdownText(formattedSections[section], { section });
    if (financingText) normalizedSections[section] = financingText;
  }
  return {
    ...result,
    title,
    type,
    summary: stripSourceMetadata(normalizeWikiText(result.summary || "", { singleLine: true })),
    companyIntroData: canonicalIntro.companyIntroData,
    companyIntro: canonicalIntro.companyIntro || normalizedIntroText,
    cleanedText: normalizeWikiText(result.cleanedText || "", { keepParagraphs: true }) || cleanText(result.cleanedText || ""),
    sections: normalizedSections,
    formattedSections,
    confidence: String(result.confidence || "").trim(),
    engine: result.engine || "local"
  };
}

function fillMissingSections(type, sections, text, deps) {
  const { templates, normalizer } = deps;
  const { normalizeWikiText, isMissingInfo, extractSectionsFromText } = normalizer;
  const fallback = buildSections(type, text, deps);
  const extracted = extractSectionsFromText(type, text);
  return Object.fromEntries(templates[type].map((name) => {
    const value = normalizeWikiText(sections[name] || "");
    if (value && !isMissingInfo(value)) return [name, value];
    return [name, extracted[name] || fallback[name]];
  }));
}

function selectSectionsForAnalysis(type, analysis, text, deps) {
  const { normalizer } = deps;
  const { normalizeSections } = normalizer;
  const sections = analysis.sections && typeof analysis.sections === "object" ? analysis.sections : {};
  if (analysis.engine === "deepseek") {
    const sectionsForNormalize = type === "公司"
      ? syncCompanySectionsFromIntroData(sections, analysis.companyIntroData, { ...deps, sourceText: text })
      : sections;
    const normalized = normalizeSections(type, sectionsForNormalize);
    return syncCompanyIntroSection(type, normalized, analysis.companyIntro, normalizer);
  }
  const selected = Object.keys(sections).length ? fillMissingSections(type, sections, text, deps) : buildSections(type, text, deps);
  return normalizeSections(
    type,
    type === "公司" ? syncCompanySectionsFromIntroData(selected, analysis.companyIntroData, { ...deps, sourceText: text }) : selected
  );
}

module.exports = {
  buildModelMaterialInput,
  analyzeMaterialLocally,
  normalizeAnalysisResult,
  fillMissingSections,
  selectSectionsForAnalysis
};
