"use strict";

const { buildCanonicalCompanyIntro, buildFormattedSections } = require("../company/entry-integration-public.js");

function createEntryCompanyIntroRestoreService({
  normalizeWikiText,
  normalizeCompanyIntroText,
  normalizeSections,
  looksLikeCompanyOneLineIntro,
  looksLikeCompanyIntroTemplateDump,
  firstUsefulCompanyIntroSentence,
  sanitizePublishedCompanySummary
} = {}) {
  function sanitizePublishedCompanyIntroAfterRegeneration(state, entryId, options = {}) {
    const entry = (state.entries || []).find((item) => item?.id === entryId);
    if (!entry || entry.type !== "公司") return;
    const summaryChanged = repairPublishedCompanySummary(entry);
    const oneLineChanged = repairPublishedCompanyOneLine(entry);
    if (options.integrityOnly === true && !summaryChanged && !oneLineChanged) return;
    if (restoreStructuredCompanyIntro(entry)) return;
    if (looksLikeCompanyOneLineIntro(entry.companyIntro) && !looksLikeCompanyIntroTemplateDump(entry.companyIntro)) return;
    const compactIntro = firstUsefulCompanyIntroSentence(entry.summary) ||
      firstUsefulCompanyIntroSentence(entry.sections?.公司简介) ||
      firstUsefulCompanyIntroSentence(entry.sections?.核心业务) ||
      normalizeWikiText(entry.summary || "", { singleLine: true });
    if (!compactIntro) return;
    entry.companyIntro = compactIntro;
    entry.sections = normalizeSections(entry.type, {
      ...(entry.sections || {}),
      公司简介: compactIntro
    });
    entry.formattedSections = buildFormattedSections(entry.sections, entry.formattedSections, {
      companyIntroData: entry.companyIntroData,
      title: entry.title
    });
  }

  function repairPublishedCompanySummary(entry) {
    if (typeof sanitizePublishedCompanySummary !== "function") return false;
    const summary = sanitizePublishedCompanySummary({
      title: entry.title,
      summary: entry.summary,
      companyIntro: entry.companyIntro,
      companyIntroData: entry.companyIntroData,
      sections: entry.sections
    });
    if (!summary || summary === entry.summary) return false;
    entry.summary = summary;
    return true;
  }

  function repairPublishedCompanyOneLine(entry) {
    if (typeof sanitizePublishedCompanySummary !== "function") return false;
    const current = String(entry.companyIntroData?.oneLine?.content || "").trim();
    if (!current) return false;
    const replacement = sanitizePublishedCompanySummary({
      title: entry.title,
      summary: current,
      companyIntro: entry.companyIntro,
      companyIntroData: {},
      sections: entry.sections
    });
    if (!replacement || replacement === current) return false;
    entry.companyIntroData = {
      ...(entry.companyIntroData || {}),
      oneLine: {
        ...(entry.companyIntroData?.oneLine || {}),
        content: replacement
      }
    };
    return true;
  }

  function restoreStructuredCompanyIntro(entry, preferredFormattedSections = null) {
    if (!entry || entry.type !== "公司" || !hasStructuredCompanyIntroData(entry.companyIntroData)) return false;
    const normalizedSections = normalizeSections(entry.type, entry.sections || {});
    const introData = withoutOneLineCompanyIntroData(entry.companyIntroData);
    const canonicalIntro = buildCanonicalCompanyIntro({
      title: entry.title,
      summary: entry.summary,
      companyIntro: "",
      companyIntroData: introData,
      sections: normalizedSections,
      normalizeCompanyIntroText,
      normalizeWikiText,
      preferSections: true
    });
    if (!canonicalIntro.companyIntro) return false;
    entry.companyIntro = canonicalIntro.companyIntro;
    entry.companyIntroData = canonicalIntro.companyIntroData || entry.companyIntroData || {};
    const currentIntroSection = String(normalizedSections.公司简介 || "").trim();
    const compactIntro = firstUsefulCompanyIntroSentence(entry.summary) ||
      firstUsefulCompanyIntroSentence(normalizedSections.公司简介) ||
      firstUsefulCompanyIntroSentence(normalizedSections.核心业务) ||
      (currentIntroSection && !looksLikeCompanyIntroTemplateDump(currentIntroSection) && looksLikeCompanyOneLineIntro(currentIntroSection) ? currentIntroSection : "") ||
      firstUsefulCompanyIntroSentence(canonicalIntro.companyIntro) ||
      entry.summary ||
      currentIntroSection ||
      canonicalIntro.companyIntro;
    if (compactIntro) {
      entry.companyIntroData = {
        ...(entry.companyIntroData || {}),
        oneLine: { ...(entry.companyIntroData?.oneLine || {}), content: compactIntro }
      };
    }
    entry.sections = normalizeSections(entry.type, {
      ...normalizedSections,
      公司简介: compactIntro
    });
    entry.formattedSections = buildFormattedSections(entry.sections, preferredFormattedSections || entry.formattedSections, {
      companyIntroData: entry.companyIntroData,
      title: entry.title
    });
    return true;
  }

  function restoreMergedCompanyIntro({
    entry,
    type,
    summary,
    sections,
    companyIntro,
    companyIntroData,
    effectiveFormattedSections,
    title
  } = {}) {
    const restoredStructuredIntro = restoreStructuredCompanyIntro(entry, effectiveFormattedSections);
    if (
      type !== "公司" ||
      restoredStructuredIntro ||
      (!looksLikeCompanyIntroTemplateDump(entry.companyIntro) && looksLikeCompanyOneLineIntro(entry.companyIntro))
    ) {
      return restoredStructuredIntro;
    }
    const compactIntro = firstUsefulCompanyIntroSentence(summary) ||
      firstUsefulCompanyIntroSentence(entry.sections?.公司简介) ||
      firstUsefulCompanyIntroSentence(entry.sections?.核心业务) ||
      firstUsefulCompanyIntroSentence(sections?.核心业务) ||
      firstUsefulCompanyIntroSentence(companyIntro) ||
      summary;
    if (!compactIntro) return false;
    entry.companyIntro = compactIntro;
    entry.companyIntroData = companyIntroData || entry.companyIntroData || {};
    entry.sections = normalizeSections(type, {
      ...(entry.sections || {}),
      公司简介: compactIntro
    });
    entry.formattedSections = buildFormattedSections(entry.sections, effectiveFormattedSections, {
      companyIntroData: entry.companyIntroData,
      title
    });
    return true;
  }

  return {
    sanitizePublishedCompanyIntroAfterRegeneration,
    restoreStructuredCompanyIntro,
    restoreMergedCompanyIntro
  };
}

function hasStructuredCompanyIntroData(data = {}) {
  if (!data || typeof data !== "object") return false;
  const moduleKeys = ["foundingTeam", "positioning", "products", "technology", "businessModel", "market", "customers", "progress", "financing"];
  const moduleCount = moduleKeys.filter((key) => structuredIntroModuleHasContent(data[key])).length;
  if (moduleCount >= 3) return true;
  const basicInfoCount = data.basicInfo && typeof data.basicInfo === "object"
    ? Object.values(data.basicInfo).filter((value) => Boolean(String(value || "").trim())).length
    : 0;
  return moduleCount >= 2 && basicInfoCount >= 2 && structuredIntroModuleHasContent(data.products);
}

function structuredIntroModuleHasContent(value) {
  if (!value) return false;
  if (Array.isArray(value)) return value.some(structuredIntroModuleHasContent);
  if (typeof value === "object") return Object.values(value).some(structuredIntroModuleHasContent);
  return Boolean(String(value || "").trim());
}

function withoutOneLineCompanyIntroData(data = {}) {
  if (!data || typeof data !== "object") return {};
  const { oneLine, ...rest } = data;
  return rest;
}

module.exports = {
  createEntryCompanyIntroRestoreService
};
