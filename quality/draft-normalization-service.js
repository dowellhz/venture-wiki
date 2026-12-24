const { normalizeSourceIds } = require("../repositories/wiki-repository.js");
const { stripSourceCitations } = require("../text/public.js");
const {
  buildFormattedSections,
  FINANCIAL_SECTION,
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  financialDataToMarkdownText,
  financingDataToMarkdownText
} = require("../company/public.js");
const { repairCompanySectionIntegrity } = require("./section-integrity-service.js");
const { normalizeValidatedClearSections, preserveValidatedSectionClears } = require("./field-update-guard.js");

function createDraftNormalizationService({
  normalizeWikiText,
  normalizeCompanyIntroText,
  normalizeType,
  normalizeSections,
  syncCompanyIntroSection,
  buildCanonicalCompanyIntro = null
}) {
  function normalizeDraft(draft = {}) {
    const title = normalizeSingleLine(draft.title);
    const type = normalizeType ? normalizeType(draft.type) || draft.type : normalizeSingleLine(draft.type);
    const summary = normalizeSingleLine(draft.summary);
    const sourceIds = normalizeSourceIds(draft.sourceIds || []);
    const rawSections = normalizeSectionValues(draft.sections || {});
    const rawCompanyIntro = protectCompanyIntroHeadings(normalizeBlockText(draft.companyIntro || rawSections.公司简介 || summary));
    if (type === "公司" && typeof buildCanonicalCompanyIntro !== "function") {
      throw new Error("Company draft normalization policy is not configured");
    }
    const canonicalIntro = type === "公司"
      ? buildCanonicalCompanyIntro({
          title,
          summary,
          companyIntro: rawCompanyIntro || summary,
          companyIntroData: draft.companyIntroData,
          sections: rawSections,
          normalizeCompanyIntroText: normalizeCompanyIntroTextValue,
          preferSections: true
        })
      : { companyIntroData: {}, companyIntro: normalizeBlockText(rawCompanyIntro || summary) };
    const companyIntroData = canonicalIntro.companyIntroData;
    const companyIntro = canonicalIntro.companyIntro;
    const repairedRawSections = repairCompanySectionIntegrity({
      type,
      sections: rawSections,
      companyIntro: [rawCompanyIntro, companyIntro, summary].filter(Boolean).join("\n\n")
    });
    const sections = syncSections(type, repairedRawSections, companyIntro || summary);
    const formattedSections = buildFormattedSections(sections, draft.formattedSections, { companyIntroData, title });
    if (formattedSections?.[FINANCIAL_SECTION]) {
      const financialText = financialDataToMarkdownText(formattedSections[FINANCIAL_SECTION]);
      if (financialText) sections[FINANCIAL_SECTION] = financialText;
    }
    for (const section of [FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]) {
      if (!formattedSections?.[section]) continue;
      const financingText = financingDataToMarkdownText(formattedSections[section], { section });
      if (financingText) sections[section] = financingText;
    }

    return preserveValidatedSectionClears({
      ...draft,
      title,
      type,
      summary,
      companyIntro,
      companyIntroData,
      sections,
      formattedSections,
      clearedSections: normalizeValidatedClearSections(draft.clearedSections)
        .filter((section) => !String(sections?.[section] || "").trim()),
      sourceIds,
      tags: normalizeTags(draft.tags),
      confidence: normalizeSingleLine(draft.confidence || ""),
      quality: draft.quality
    }, draft);
  }

  function normalizeSingleLine(value) {
    const text = stripSourceCitations(normalizeText(value, { singleLine: true }), " ");
    return stripObjectDump(text);
  }

  function normalizeBlockText(value) {
    const text = stripSourceCitations(normalizeText(value, { keepParagraphs: true }), " ");
    return stripObjectDump(text);
  }

  function normalizeCompanyIntroTextValue(value, title) {
    const protectedText = protectCompanyIntroHeadings(value);
    const text = normalizeCompanyIntroText
      ? normalizeCompanyIntroText(protectedText, title)
      : normalizeBlockText(protectedText);
    return stripObjectDump(text);
  }

  function normalizeText(value, options) {
    const plain = valueToText(value);
    return normalizeWikiText ? normalizeWikiText(plain, options) : plain.trim();
  }

  function normalizeSectionValues(sections) {
    return Object.fromEntries(Object.entries(sections || {})
      .map(([key, value]) => [key, normalizeBlockText(value)])
      .filter(([key, value]) => String(key || "").trim() && value));
  }

  function syncSections(type, sections, companyIntro) {
    const normalized = normalizeSections ? normalizeSections(type, sections || {}) : sections || {};
    return syncCompanyIntroSection ? syncCompanyIntroSection(type, normalized, companyIntro) : normalized;
  }

  return { normalizeDraft };
}

function valueToText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(valueToText).filter(Boolean).join("\n");
  if (typeof value === "object") {
    if (typeof value.content === "string") return value.content;
    if (typeof value.text === "string") return value.text;
    return Object.entries(value)
      .map(([key, fieldValue]) => {
        const text = valueToText(fieldValue).trim();
        return text ? `${key}：${text}` : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return String(value);
}

function stripObjectDump(text) {
  return String(text || "")
    .replace(/\[object Object]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function protectCompanyIntroHeadings(text) {
  const headings = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东";
  return String(text || "")
    .replace(new RegExp(`\\s+(?=\\d{1,2}\\.\\s*(?:${headings}))`, "g"), "\n\n")
    .replace(new RegExp(`(\\d{1,2}\\.\\s*(?:${headings}))[:：]?\\s+`, "g"), "$1\n");
}

function normalizeTags(tags) {
  return Array.from(new Set((Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag || "").trim())
    .filter(Boolean)));
}

module.exports = { createDraftNormalizationService, valueToText, stripObjectDump, protectCompanyIntroHeadings };
