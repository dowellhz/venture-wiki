"use strict";

const { normalizeCompactMarkdownTables } = require("./markdown-table-normalizer.js");
const {
  matchSourceCitations,
  normalizeSourceCitations,
  collapseRepeatedCitations
} = require("./citation-utils.js");
const {
  isMissingInfo,
  stripMissingInfoPhrases
} = require("./missing-info-utils.js");
const { stripOrphanLeadingCommas } = require("./section-punctuation-normalizer.js");

function createWikiCompanySectionNormalizer({
  templates = {},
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
  isCompanyIntroNoiseLine,
  isWebsiteBoilerplateLine,
  formatFinalWikiText,
  normalizeMarkdownTableSectionText,
  hasMarkdownTable,
  stripMarkdownTableRows,
  splitSectionFragments,
  financingNormalizer
} = {}) {
  function normalizeSections(type, sections) {
    if (["行业", "速递", "人物", "政策法规"].includes(type)) return normalizeDocumentSections(type, sections);
    if (type === "公司") return normalizeCompanySections(sections);
    const template = templates[type] || templates.内部项目;
    return Object.fromEntries(template.map((name) => {
      const value = sanitizeCompanySectionValue(name, readSectionValue(sections, name));
      return [name, value || ""];
    }));
  }

  function normalizeCompanySections(sections) {
    const template = templates.公司 || [];
    return Object.fromEntries(template.map((name) => {
      const value = sanitizeCompanySectionValue(name, readSectionValue(sections, name));
      return [name, value || ""];
    }));
  }

  function sanitizeSectionValue(name, value) {
    return sanitizeCompanySectionValue(name, value);
  }

  function sanitizeCompanySectionValue(name, value) {
    const schema = companySectionSchema(name);
    const tableCandidate = normalizeCompactMarkdownTables(stripSourceMetadataPreserveLineBreaks(textToPlainString(value)));
    if (schema.kind === "table" && hasMarkdownTable(tableCandidate)) {
      const tableText = stripMissingInfoPhrasesPreserveLineBreaks(
        stripDocumentHeaderNoisePreserveLineBreaks(stripInternalSourcePriorityNotesPreserveLineBreaks(tableCandidate))
      ).trim();
      return normalizeMarkdownTableSectionText(collapseRepeatedCitations(tableText));
    }
    const rawValue = normalizeCompactMarkdownTables(stripSourceMetadata(normalizeWikiText(value, { keepParagraphs: true })));
    if (schema.kind !== "table" && hasMarkdownTable(rawValue)) {
      return sanitizeCompanyProseSection(name, stripMarkdownTableRows(rawValue));
    }
    let text = cleanPublicPageText(stripDocumentHeaderNoise(stripInternalSourcePriorityNotes(rawValue)))
      .split(/\n+/)
      .map((line) => normalizeFactSentence(line))
      .filter(Boolean)
      .filter((line) => !isMetadataSentence(line))
      .filter((line) => !isCompanySectionNoiseLine(name, line))
      .filter((line) => !isWebsiteBoilerplateLine(line))
      .join("\n");
    text = stripMissingInfoPhrases(stripSourceMetadata(text)).trim();
    if (!text || isMissingInfo(text)) return text || "";
    if (schema.kind === "table" && hasMarkdownTable(text)) {
      return normalizeMarkdownTableSectionText(collapseRepeatedCitations(text));
    }
    const sectionCitations = normalizeSourceCitations(matchSourceCitations(text));
    if (name === "融资历史") {
      text = formatFinancingHistoryText(text, sectionCitations) || text;
    }
    if (schema.kind === "table") return formatCompanyTableFallback(name, text);
    text = enforceSectionInvariants(name, text);
    if (schema.kind === "natural") text = stripMarkdownTableRows(text);
    if (!text) return "";
    return stripOrphanLeadingCommas(
      formatFinalWikiText(collapseRepeatedCitations(text), { maxParagraphLength: 180 })
    );
  }

  function sanitizeCompanyProseSection(name, value) {
    let text = cleanPublicPageText(stripDocumentHeaderNoise(stripInternalSourcePriorityNotes(stripSourceMetadata(value))))
      .split(/\n+/)
      .map((line) => normalizeFactSentence(line))
      .filter(Boolean)
      .filter((line) => !isMetadataSentence(line))
      .filter((line) => !isCompanySectionNoiseLine(name, line))
      .filter((line) => !isWebsiteBoilerplateLine(line))
      .join("\n");
    text = stripMissingInfoPhrases(text).trim();
    if (!text || isMissingInfo(text)) return text || "";
    text = enforceSectionInvariants(name, text);
    if (!text) return "";
    return stripOrphanLeadingCommas(
      formatFinalWikiText(collapseRepeatedCitations(text), { maxParagraphLength: 180 })
    );
  }

  function companySectionSchema(name) {
    if (["本轮融资", "融资历史", "财务与经营数据", "客户与案例"].includes(name)) return { kind: "table" };
    if (name === "经营进展") return { kind: "natural" };
    return { kind: "prose" };
  }

  function formatCompanyTableFallback(name, text) {
    const value = collapseRepeatedCitations(text).trim();
    if (!value) return "";
    if (hasMarkdownTable(value)) return normalizeMarkdownTableSectionText(value);
    if (name === "融资历史") return formatFinancingHistoryText(value) || formatFinalWikiText(value, { maxParagraphLength: 180 });
    return formatFinalWikiText(value, { maxParagraphLength: 180 });
  }

  function stripSourceMetadataPreserveLineBreaks(value) {
    return applyPreservingLineBreaks(value, stripSourceMetadata);
  }

  function stripDocumentHeaderNoisePreserveLineBreaks(value) {
    return applyPreservingLineBreaks(value, stripDocumentHeaderNoise);
  }

  function stripInternalSourcePriorityNotesPreserveLineBreaks(value) {
    return applyPreservingLineBreaks(value, stripInternalSourcePriorityNotes);
  }

  function stripMissingInfoPhrasesPreserveLineBreaks(value) {
    return applyPreservingLineBreaks(value, stripMissingInfoPhrases);
  }

  function applyPreservingLineBreaks(value, transform) {
    const marker = "__EW_LINE_BREAK__";
    return transform(String(value || "").replace(/\r\n/g, "\n").replace(/\n/g, marker))
      .replace(new RegExp(marker, "g"), "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .trim();
  }

  function enforceSectionInvariants(name, text) {
    if (name === "本轮融资" || name === "商业模式") return text;
    if (name !== "财务与经营数据") return text;
    const fragments = splitSectionFragments(text);
    if (fragments.length <= 1) return text;
    const hasFinancialFragment = fragments.some(hasFinancialOrOperatingSignal);
    if (!hasFinancialFragment) return text;
    const kept = fragments.filter((fragment) => !isPureFinancingFragment(fragment));
    return kept.length ? kept.join(" ") : text;
  }

  function isCompanySectionNoiseLine(name, line) {
    if (!isCompanyIntroNoiseLine(line)) return false;
    if (["本轮融资", "融资历史"].includes(name)) return false;
    if (name === "行业地位" && hasIndustryPositionSignal(line)) return false;
    if (name === "财务与经营数据" && hasFinancialOrOperatingSignal(line)) return false;
    return true;
  }

  function hasIndustryPositionSignal(value) {
    const text = String(value || "");
    return [
      "第一",
      "领先",
      "全球",
      "世界",
      "排名",
      "奖",
      "认可",
      "市场地位",
      "行业地位",
      "头部",
      "龙头",
      "创纪录",
      "第一梯队",
      "最大"
    ].some((keyword) => text.includes(keyword));
  }

  function hasFinancialOrOperatingSignal(fragment) {
    return /(ARR|收入|营收|利润|毛利|成本|现金流|注册资本|付费用户|客户数|订单|GMV|全职员工|员工|团队规模|人数|万元|亿元|人民币|美元|%)/i.test(String(fragment || ""));
  }

  function isPureFinancingFragment(fragment) {
    const value = String(fragment || "");
    return /(本轮|计划融资|融资|投资方|领投|跟投|投后估值|估值|天使轮|种子轮|Pre-?A|A轮|B轮|C轮|D轮|E轮|F轮|出让|股权)/i.test(value) &&
      !hasFinancialOrOperatingSignal(value);
  }

  function formatFinancingHistoryText(text, fallbackCitations = []) {
    return financingNormalizer.formatFinancingHistoryText(text, fallbackCitations);
  }

  return {
    normalizeSections,
    sanitizeSectionValue,
    enforceSectionInvariants
  };
}

module.exports = {
  createWikiCompanySectionNormalizer
};
