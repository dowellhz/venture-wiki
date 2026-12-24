"use strict";

const { isFinancingFieldDump } = require("../company-financing-field-dump.js");
const { isCompanyIntroTemplateDump } = require("../company-intro-section-quality.js");
const {
  companyNamesBrandOrLegalEquivalent
} = require("../../model/company-name-match-utils.js");
const {
  looksLikeCompanySummarySourceChrome
} = require("../../../shared-company/company-summary-quality.js");
const {
  COMPANY_CAPITAL_MARKET_RE,
  COMPANY_DEFINITION_RE,
  COMPANY_NEWS_LEAD_RE,
  COMPANY_ORGANIZATION_TYPE_PATTERN
} = require("../../model/company-definition-patterns.js");
const {
  buildFinding,
  clean,
  isRadarQualityProfile
} = require("./company-quality-utils.js");

function inspectDefinitionFields(entry, findings, suggestions, options = {}) {
  const summary = clean(entry.summary);
  const oneLine = clean(entry.companyIntroData?.oneLine?.content);
  const replacement = buildDefinitionSuggestion(entry);
  if (summary && (!isCompanyDefinitionText(summary) || !definitionSubjectMatchesCompany(summary, entry))) {
    findings.push(buildFinding(
      isRadarQualityProfile(options.profile) ? "info" : "warn",
      "company_summary_not_definition",
      "顶部摘要不是公司定义式",
      "summary 应描述公司定位、核心业务、客户/场景和发展状态，不能使用新闻、融资或 IPO 标题。"
    ));
    if (replacement) suggestions.push({ field: "summary", value: replacement, reason: "用业务与运营状态重建顶部摘要" });
  }
  if (oneLine && (!isCompanyDefinitionText(oneLine) || !definitionSubjectMatchesCompany(oneLine, entry))) {
    findings.push(buildFinding(
      isRadarQualityProfile(options.profile) ? "warn" : "error",
      "company_one_line_not_definition",
      "一句话简介不是公司定义式",
      "一句话简介必须回答公司做什么业务、服务谁、当前运营状态如何，不能写成新闻标题或融资事件。"
    ));
    if (replacement) suggestions.push({ field: "companyIntroData.oneLine.content", value: replacement, reason: "用业务与运营状态重建一句话简介" });
  }
}

function isCompanyDefinitionText(value = "") {
  const text = clean(value);
  if (!text) return false;
  if (isFinancingFieldDump(text)) return false;
  if (looksLikeCompanySummarySourceChrome(text)) return false;
  if (COMPANY_NEWS_LEAD_RE.test(text)) return false;
  const firstSentence = text.split(/(?<=[。！？!?；;])\s*/)[0] || text;
  if (COMPANY_CAPITAL_MARKET_RE.test(firstSentence) && !COMPANY_DEFINITION_RE.test(firstSentence)) return false;
  return COMPANY_DEFINITION_RE.test(text);
}

function buildDefinitionSuggestion(entry = {}) {
  const title = clean(entry.title);
  const candidates = [
    entry.companyIntroData?.positioning?.content,
    !isCompanyIntroTemplateDump(entry.sections?.公司简介) && !isFinancingFieldDump(entry.sections?.公司简介) ? entry.sections?.公司简介 : "",
    isCompanyDefinitionText(entry.companyIntroData?.oneLine?.content) ? entry.companyIntroData?.oneLine?.content : "",
    entry.sections?.核心业务,
    entry.companyIntroData?.products?.content,
    entry.sections?.行业地位,
    entry.companyIntroData?.businessModel?.content
  ].map(clean).filter((item) => item && definitionSubjectMatchesCompany(item, entry));
  const business = candidates.find((item) => COMPANY_DEFINITION_RE.test(item)) || candidates[0] || "";
  if (!business) return "";
  const sentence = (business.split(/(?<=[。！？!?；;])\s*/).find((item) => COMPANY_DEFINITION_RE.test(item)) || business).slice(0, 140);
  if (!title || sentence.startsWith(title)) return sentence;
  if (/^(?:公司|其|该公司)/.test(sentence)) return `${title}${sentence}`;
  return sentence;
}

function definitionSubjectMatchesCompany(value = "", entry = {}) {
  const text = clean(value);
  if (!text) return true;
  const firstSentence = text.split(/(?<=[。！？!?；;])\s*/)[0] || text;
  const subject = extractDefinitionSubject(firstSentence);
  if (!subject || isGenericDefinitionSubject(subject)) return true;
  const names = [
    entry.title,
    entry.companyIntroData?.basicInfo?.公司名称,
    ...(Array.isArray(entry.companyAliases) ? entry.companyAliases : []),
    ...(Array.isArray(entry.aliases) ? entry.aliases : [])
  ].map(clean).filter(Boolean);
  if (!names.length) return true;
  return names.some((name) => companyNamesBrandOrLegalEquivalent(subject, name));
}

function extractDefinitionSubject(value = "") {
  const text = clean(value);
  if (!text) return "";
  const patterns = [
    /^([^，,：:；;。！？!?]{1,64}?)\s*(?:是|为)(?:一(?:家|间))?/,
    new RegExp(`(?:^|[，,：:；;])\\s*([^，,：:；;。！？!?]{1,64}?)\\s*(?:是|为)(?:一(?:家|间))?(?=[^，,：:；;。！？!?]{1,120}(?:${COMPANY_ORGANIZATION_TYPE_PATTERN}))`, "g"),
    /(?:^|[，,：:；;])\s*([^，,：:；;。！？!?]{1,64}?)\s*(?:专注于?|聚焦于?|致力于?|面向|提供(?!商)|从事)/
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    return clean(match[1])
      .replace(/\s*[（(](?:简称|下称|英文名|品牌名)[^）)]{0,40}[）)]\s*$/u, "")
      .replace(/^[，,。；;\s]+|[，,。；;\s]+$/g, "");
  }
  return "";
}

function isGenericDefinitionSubject(value = "") {
  const subject = clean(value);
  if (!subject) return true;
  return /^(?:公司|该公司|本公司|其|它|该企业|本企业|公司业务|核心业务|其核心业务)$/.test(subject);
}

module.exports = {
  buildDefinitionSuggestion,
  definitionSubjectMatchesCompany,
  extractDefinitionSubject,
  inspectDefinitionFields,
  isGenericDefinitionSubject,
  isCompanyDefinitionText
};
