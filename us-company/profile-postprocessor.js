"use strict";

const { stripOrphanLeadingCommas } = require("../text/public.js");

const { buildFormattedSections } = require("../shared-company/company-financial-section-structure.js");
const { FINANCIAL_SECTION, financialDataToMarkdownText } = require("../shared-company/company-financial-data-service.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  financingDataToMarkdownText
} = require("../shared-company/company-financing-data-service.js");
const { buildCanonicalCompanyIntro } = require("./model/company-intro-builder.js");
const { createCompanyEvidenceService } = require("../shared-company/company-evidence-service.js");
const { normalizeUsCompanyEvidenceSources } = require("./evidence/source-evidence-adapter.js");
const { inferInvestmentField } = require("./ingest/ingest-investment-taxonomy.js");
const { hasCompanyDefinition, isNewsHeadlineLike } = require("./ai/radar-normalizer.js");
const { isMissingInfoText, isPlaceholderOnlyText } = require("../shared/no-evidence-text.js");

function normalizeUsCompanyAnalysisResult(result = {}, deps = {}) {
  return normalizeAnalysisResult(
    {
      ...result,
      type: "公司",
      title: result.title || result.nameEn || result.companyName || ""
    },
    {
      templates: { 公司: true },
      normalizer: createUsCompanyNormalizer(),
      ...deps
    }
  );
}

function buildUsCompanyFieldEvidence(entry = {}, sources = [], options = {}) {
  return createCompanyEvidenceService(options).buildFieldEvidence(
    { ...entry, type: "公司" },
    normalizeUsCompanyEvidenceSources(sources)
  );
}

function normalizeAnalysisResult(result, deps) {
  const { templates, normalizer } = deps;
  const { normalizeWikiText, normalizeCompanyIntroText, cleanText, normalizeSections } = normalizer;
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
    summary: normalizeWikiText(result.summary || "", { singleLine: true }),
    companyIntroData: canonicalIntro.companyIntroData,
    companyIntro: canonicalIntro.companyIntro || normalizedIntroText,
    cleanedText: normalizeWikiText(result.cleanedText || "", { keepParagraphs: true }) || cleanText(result.cleanedText || ""),
    sections: normalizedSections,
    formattedSections,
    confidence: String(result.confidence || "").trim(),
    engine: result.engine || "local"
  };
}

function syncCompanySectionsFromIntroData(sections = {}, companyIntroData = {}, deps = {}) {
  const { normalizer = {}, investmentFieldTaxonomy = [], intakeRules = {}, sourceText = "" } = deps;
  const next = { ...(sections || {}) };
  syncInvestmentSectionFromIntroData(next, companyIntroData, { normalizer, investmentFieldTaxonomy, intakeRules });
  const sourceFacts = extractCompanySourceFacts([sourceText, collectCompanyIntroDataText(companyIntroData)].filter(Boolean).join("\n"));
  syncFinancingSectionsFromIntroData(next, companyIntroData, { normalizer, sourceFacts });
  syncFinancialSectionFromIntroData(next, companyIntroData, { normalizer, sourceFacts });
  return next;
}

function syncInvestmentSectionFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {}, investmentFieldTaxonomy = [], intakeRules = {} } = {}) {
  const current = String(sections.投资领域 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const industry = String(companyIntroData?.basicInfo?.所属行业 || "").trim();
  if (industry) {
    sections.投资领域 = industry;
    return sections;
  }
  const text = collectCompanyIntroDataText(companyIntroData);
  const inferred = inferInvestmentField(text, investmentFieldTaxonomy || [], intakeRules || {});
  if (inferred && !normalizer.isMissingInfo?.(inferred)) {
    sections.投资领域 = inferred;
    return sections;
  }
  return sections;
}

function syncFinancingSectionsFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {}, sourceFacts = {} } = {}) {
  const financing = companyIntroData?.financing || {};
  const rounds = Array.isArray(financing.rounds) ? financing.rounds.filter(Boolean) : [];
  if (rounds.length) return sections;
  const currentHistory = String(sections[FINANCING_HISTORY_SECTION] || "").trim();
  if (currentHistory && !isMissingCompanySectionValue(currentHistory, normalizer)) return sections;
  if (sourceFacts.cumulativeFinancing) {
    sections[FINANCING_HISTORY_SECTION] = `官网/公开资料披露累计融资金额为${sourceFacts.cumulativeFinancing}，但当前来源未披露具体融资轮次、时间和投资方。`;
    return sections;
  }
  const content = String(financing.content || "").trim();
  const text = content || collectCompanyIntroDataText(companyIntroData);
  const financingFacts = extractSentencesByPattern(text, /融资|投资方|股东|估值/).filter((line) => !/最近一轮|本轮/.test(line));
  if (financingFacts.length) sections[FINANCING_HISTORY_SECTION] = financingFacts.join(" ");
  return sections;
}

function syncFinancialSectionFromIntroData(sections = {}, companyIntroData = {}, options = {}) {
  const { normalizer = {}, sourceFacts = {} } = options;
  const current = String(sections.财务与经营数据 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const financialMetrics = companyIntroData?.progress?.financialMetrics || "";
  if (financialMetrics && !isMissingCompanySectionValue(financialMetrics, normalizer)) {
    sections.财务与经营数据 = financialMetrics;
    return sections;
  }
  const sourceMetrics = formatSourceOperatingMetrics(sourceFacts);
  if (sourceMetrics) {
    sections.财务与经营数据 = sourceMetrics;
    return sections;
  }
  const operatingFacts = extractSentencesByPattern(
    collectCompanyIntroDataText(companyIntroData),
    /研发中心|生产基地|GMP|平方米|平米|产能|员工|团队规模|客户数|订单|收入|营收|利润|现金流|专利/
  ).filter((line) => !/融资/.test(line));
  if (operatingFacts.length) sections.财务与经营数据 = operatingFacts.join(" ");
  return sections;
}

function extractCompanySourceFacts(text) {
  const normalized = normalizeMetricText(text);
  return {
    cumulativeFinancing: extractMetricBeforeLabel(normalized, /Cumulative financing amount/i) || extractChineseCumulativeFinancing(normalized),
    manufacturingSite: extractMetricBeforeLabel(normalized, /Manufacturing site/i),
    rdCenter: extractMetricBeforeLabel(normalized, /R&D Center/i) || extractMetricBeforeLabel(normalized, /R\s*&\s*D\s*Center/i),
    patents: extractMetricBeforeLabel(normalized, /Granted invention patents/i)
  };
}

function isMissingCompanySectionValue(value, normalizer = {}) {
  const text = String(value || "").trim();
  if (!text) return true;
  if (normalizer.isMissingInfo?.(text)) return true;
  return isMissingInfoText(text) || /^无具体(?:财务|经营|融资)?指标?披露/.test(text);
}

function normalizeMetricText(text) {
  return String(text || "")
    .replace(/[_*`]/g, "")
    .replace(/&nbsp;|\u00a0/gi, " ")
    .replace(/Million\s*RMB/gi, "Million RMB")
    .replace(/([0-9])\s*\+\s*/g, "$1+ ")
    .replace(/[ \t]+/g, " ")
    .replace(/\r/g, "\n")
    .trim();
}

function extractMetricBeforeLabel(text, labelPattern) {
  const lines = String(text || "")
    .split(/\n+/)
    .map((line) => line.replace(/^[-\s/]+/, "").trim())
    .filter(Boolean);
  for (let index = 0; index < lines.length; index += 1) {
    if (!labelPattern.test(lines[index])) continue;
    const previous = lines[index - 1] || "";
    const inline = lines[index].replace(labelPattern, "").trim();
    const value = normalizeMetricValue(previous || inline);
    if (value) return value;
  }
  const inlinePattern = new RegExp(`([0-9][0-9.,+\\s]*(?:㎡|m2|sqm|Million\\s*RMB|RMB|万元|亿元|项|件)?)\\s+${labelPattern.source}`, "i");
  const match = String(text || "").match(inlinePattern);
  return normalizeMetricValue(match?.[1] || "");
}

function extractChineseCumulativeFinancing(text) {
  const match = String(text || "").match(/(?:累计|累积)[^。；;\n]{0,12}融资(?:金额|额)?[^0-9一二三四五六七八九十百千万亿]{0,8}([0-9][0-9.,+]*\s*(?:亿元|亿|万元|Million\s*RMB|RMB))/i);
  return normalizeMetricValue(match?.[1] || "");
}

function normalizeMetricValue(value) {
  return String(value || "")
    .replace(/[_*`]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+(㎡|项|件|亿元|万元)$/g, "$1")
    .trim()
    .replace(/^[-/]+\s*/, "");
}

function formatSourceOperatingMetrics(facts = {}) {
  const parts = [];
  if (facts.cumulativeFinancing) parts.push(`累计融资金额${facts.cumulativeFinancing}`);
  if (facts.manufacturingSite) parts.push(`生产基地${facts.manufacturingSite}`);
  if (facts.rdCenter) parts.push(`研发中心${facts.rdCenter}`);
  if (facts.patents) parts.push(`授权发明专利${/\D/.test(facts.patents) ? facts.patents : `${facts.patents}项`}`);
  return parts.length ? `官网/公开资料披露：${parts.join("，")}。` : "";
}

function collectCompanyIntroDataText(value) {
  if (!value || typeof value !== "object") return "";
  const parts = [];
  const visit = (item) => {
    if (!item) return;
    if (typeof item === "string" || typeof item === "number") {
      parts.push(String(item));
      return;
    }
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (typeof item === "object") Object.values(item).forEach(visit);
  };
  visit(value);
  return parts.join("\n");
}

function extractSentencesByPattern(text, pattern) {
  const seen = new Set();
  return String(text || "")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length >= 8 && pattern.test(item))
    .filter((item) => {
      const key = item.replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

function normalizeType(type, templates) {
  return Object.hasOwn(templates, type) ? type : "";
}

function createUsCompanyNormalizer() {
  return {
    normalizeWikiText,
    stripSourceMetadata,
    normalizeCompanyIntroText,
    cleanText,
    normalizeSections,
    isMissingInfo
  };
}

function normalizeSections(type, sections = {}) {
  if (type !== "公司") return sections || {};
  const next = {};
  for (const [key, value] of Object.entries(sections || {})) {
    const title = normalizeWikiText(key, { singleLine: true });
    const body = cleanUsCompanySectionBody(title, normalizeWikiText(value, { keepParagraphs: true }));
    if (title && body) next[title] = body;
  }
  return next;
}

function cleanUsCompanySectionBody(title = "", body = "") {
  const text = normalizeWikiText(body, { keepParagraphs: true });
  if (!text || isMissingInfo(text)) return "";
  if (/^(公司简介|公司定位)$/.test(title) && isNewsHeadlineLike(text) && !hasCompanyDefinition(text, "zh")) return "";
  if (title === FINANCIAL_SECTION && isFinancingOnlyFinancialSection(text)) return "";
  return stripOrphanLeadingCommas(text);
}

function normalizeCompanyIntroText(value = "") {
  return normalizeWikiText(value, { keepParagraphs: true });
}

function normalizeWikiText(value = "", options = {}) {
  const text = String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return options.singleLine ? text.replace(/\s+/g, " ").trim() : text;
}

function stripSourceMetadata(value = "") {
  return String(value || "").replace(/\s*\[(?:S|R)\d+]\s*/g, " ").replace(/\s+/g, " ").trim();
}

function cleanText(value = "") {
  return normalizeWikiText(value, { keepParagraphs: true });
}

function isMissingInfo(value = "") {
  const text = String(value || "").trim();
  return isPlaceholderOnlyText(text) || /^(无具体(?:财务|经营|融资)?指标?披露|未披露|暂无|不详)/.test(text);
}

function isFinancingOnlyFinancialSection(value = "") {
  const text = String(value || "").trim();
  if (!text) return false;
  const hasFinancing = /融资|投资方|领投|跟投|估值|募资|funding|financing|raised|series\s+[a-j]|seed round/i.test(text);
  const hasOperatingMetric = /收入|营收|利润|现金流|客户|订单|员工|团队|产能|生产|专利|ARR|MRR|revenue|customers?|employees?|orders?|capacity|patents?/i.test(text);
  return hasFinancing && !hasOperatingMetric;
}

module.exports = {
  normalizeUsCompanyAnalysisResult,
  normalizeAnalysisResult,
  syncCompanySectionsFromIntroData,
  buildUsCompanyFieldEvidence,
  collectCompanyIntroDataText,
  extractCompanySourceFacts,
  cleanUsCompanySectionBody,
  isMissingCompanySectionValue
};
