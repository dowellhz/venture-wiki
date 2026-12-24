const {
  buildCompanyIntroDataFromSections,
  mergeCompanyIntroData,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("./company-intro-schema.js");
const { cleanBasicInfoFieldValue } = require("../../shared-company/company-intro-basic-info.js");
const { getLatestFinancingRound } = require("../../shared-company/company-intro-financing.js");
const {
  looksLikeCompanySummarySourceChrome,
  looksLikeTruncatedCompanySnippet
} = require("../../shared-company/company-summary-quality.js");
const {
  COMPANY_CAPITAL_MARKET_RE,
  COMPANY_DEFINITION_RE,
  COMPANY_NEWS_LEAD_RE
} = require("./company-definition-patterns.js");

function buildCanonicalCompanyIntro({
  title = "",
  summary = "",
  companyIntro = "",
  companyIntroData = null,
  sections = {},
  normalizeCompanyIntroText = null,
  normalizeWikiText = null,
  preferSections = true
} = {}) {
  const textData = sanitizeCompanyIntroOneLineData(
    ensureIntroTextData(normalizeCompanyIntroData(companyIntro || "", { title }), companyIntro),
    { title }
  );
  const structuredData = sanitizeCompanyIntroOneLineData(
    normalizeCompanyIntroData(companyIntroData || {}, { title }),
    { title }
  );
  const sectionData = sanitizeCompanyIntroOneLineData(
    buildCompanyIntroDataFromSections({ title, summary, sections }),
    { title }
  );
  const canonicalData = preferSections
    ? mergeCompanyIntroData(textData, structuredData, sectionData)
    : mergeCompanyIntroData(sectionData, structuredData, textData);
  repairCompanyIntroOneLineDefinition(canonicalData, { title });
  if (structuredData.basicInfo && Object.keys(structuredData.basicInfo).length) {
    const basicInfo = preferSections
      ? mergeCompanyIntroData({ basicInfo: textData.basicInfo || {} }, { basicInfo: sectionData.basicInfo || {} }, { basicInfo: structuredData.basicInfo }).basicInfo
      : mergeCompanyIntroData({ basicInfo: sectionData.basicInfo || {} }, { basicInfo: textData.basicInfo || {} }, { basicInfo: structuredData.basicInfo }).basicInfo;
    if (basicInfo && Object.keys(basicInfo).length) canonicalData.basicInfo = basicInfo;
  }
  if (structuredData.foundingTeam?.content) {
    canonicalData.foundingTeam = structuredData.foundingTeam;
  }
  if (hasStructuredFinancing(structuredData.financing)) {
    canonicalData.financing = structuredData.financing;
  }
  syncCompanyStageFromFinancing(canonicalData);
  const renderedIntro = renderCompanyIntroData(canonicalData, { title });
  const fallbackIntro = renderedIntro || safeCompanyIntroFallback(companyIntro, summary, { title });
  const normalizedIntro = normalizeCompanyIntroText
    ? normalizeCompanyIntroText(fallbackIntro, title)
    : normalizeText(fallbackIntro, normalizeWikiText);
  return {
    companyIntroData: canonicalData,
    companyIntro: normalizedIntro
  };
}

function syncCompanyStageFromFinancing(data = {}) {
  const rounds = (Array.isArray(data?.financing?.rounds) ? data.financing.rounds : [])
    .filter((round) => cleanBasicInfoFieldValue("公司阶段", round?.round || round?.stage || round?.轮次 || ""));
  const latest = getLatestFinancingRound(rounds);
  const stage = cleanBasicInfoFieldValue("公司阶段", latest?.round || "");
  if (!stage) return data;
  data.basicInfo = { ...(data.basicInfo || {}), 公司阶段: stage };
  return data;
}

function sanitizeCompanyIntroOneLineData(data, { title = "" } = {}) {
  if (!data || typeof data !== "object") return {};
  const next = { ...data };
  const oneLine = cleanValue(next.oneLine?.content || "");
  if (oneLine && (
    isFinancingNewsIntro(oneLine, { title })
    || looksLikeRadarMaterialHeaderIntro(oneLine)
    || looksLikeTruncatedIntroSnippet(oneLine)
    || looksLikeCompanySummarySourceChrome(oneLine)
  )) {
    delete next.oneLine;
  }
  return next;
}

function repairCompanyIntroOneLineDefinition(data, { title = "" } = {}) {
  if (!data || typeof data !== "object") return;
  const oneLine = cleanValue(data.oneLine?.content || "");
  if (oneLine && isCompanyDefinitionIntro(oneLine, { title })) return;
  const replacement = buildOneLineDefinitionCandidate(data, { title });
  if (!replacement) return;
  if (
    !oneLine
    || isFinancingNewsIntro(oneLine, { title })
    || isNewsOrCapitalMarketIntro(oneLine)
    || looksLikeCompanySummarySourceChrome(oneLine)
  ) {
    data.oneLine = {
      ...(data.oneLine || {}),
      content: replacement
    };
  }
}

function buildOneLineDefinitionCandidate(data, { title = "" } = {}) {
  const candidates = [
    data.positioning?.content,
    data.products?.content,
    data.businessModel?.content,
    data.market?.content,
    data.customers?.content,
    data.progress?.overall,
    data.progress?.mainBusiness
  ].map(cleanValue).filter(Boolean);
  for (const candidate of candidates) {
    const sentence = firstDefinitionSentence(candidate);
    if (!sentence) continue;
    const company = cleanValue(title);
    if (!company || sentence.startsWith(company)) return sentence;
    if (/^(?:公司|其|该公司)/.test(sentence)) return `${company}${sentence}`;
    return sentence;
  }
  return "";
}

function firstDefinitionSentence(value = "") {
  return cleanValue(value)
    .split(/(?<=[。！？!?；;])\s*/)
    .map(cleanValue)
    .find((sentence) => COMPANY_DEFINITION_RE.test(sentence) && !isNewsOrCapitalMarketIntro(sentence)) || "";
}

function isCompanyDefinitionIntro(value, { title = "" } = {}) {
  const text = cleanValue(value);
  if (!text || isNewsOrCapitalMarketIntro(text)) return false;
  if (isFinancingNewsIntro(text, { title })) return false;
  if (looksLikeCompanySummarySourceChrome(text)) return false;
  return COMPANY_DEFINITION_RE.test(text);
}

function isNewsOrCapitalMarketIntro(value = "") {
  const text = cleanValue(value);
  if (!text) return false;
  const firstSentence = text.split(/(?<=[。！？!?；;])\s*/)[0] || text;
  return COMPANY_NEWS_LEAD_RE.test(firstSentence)
    || (COMPANY_CAPITAL_MARKET_RE.test(firstSentence) && !COMPANY_DEFINITION_RE.test(firstSentence));
}

function looksLikeRadarMaterialHeaderIntro(value = "") {
  const text = cleanValue(value);
  if (!text) return false;
  const labels = ["公司名称", "融资日期", "融资轮次", "融资金额", "投资方", "所属行业", "新闻摘要", "来源新闻正文"];
  const hitCount = labels.reduce((count, label) => count + (new RegExp(`${label}[:：]`).test(text) ? 1 : 0), 0);
  return hitCount >= 3;
}

function looksLikeTruncatedIntroSnippet(value = "") {
  const text = cleanValue(value);
  if (!text) return false;
  if (!/(?:\.\.\.|…)$/.test(text)) return false;
  return looksLikeTruncatedCompanySnippet(text) || looksLikeRadarMaterialHeaderIntro(text);
}

function safeCompanyIntroFallback(companyIntro, summary, { title = "" } = {}) {
  for (const value of [companyIntro, summary]) {
    const text = cleanValue(value);
    if (text && !isFinancingNewsIntro(text, { title })) return text;
  }
  return "";
}

function ensureIntroTextData(data, companyIntro) {
  if (data && Object.keys(data).length) return data;
  const text = cleanValue(companyIntro);
  return text ? { oneLine: { content: text } } : {};
}

function hasStructuredFinancing(value) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value.rounds) && value.rounds.length > 0) return true;
  return Boolean(cleanValue(value.content || ""));
}

function normalizeText(value, normalizeWikiText) {
  if (normalizeWikiText) return normalizeWikiText(value || "", { keepParagraphs: true });
  return String(value || "").trim();
}

function cleanValue(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isFinancingNewsIntro(value, { title = "" } = {}) {
  const text = cleanValue(value);
  if (!text) return false;
  const company = cleanValue(title);
  const compact = company ? text.replace(new RegExp(escapeRegExp(company), "g"), "") : text;
  const financingHeadline = /(?:获|获得|完成|宣布|取得|拿到)[^。！？!?；;]{0,50}(?:融资|投资)|融资金额|本轮融资由|领投|跟投/.test(text);
  if (!financingHeadline) return false;
  const companyDefinition = /(?:是|为)一家[^。！？!?；;]{0,80}(?:公司|企业|服务商|供应商|平台|厂商)|(?:专注|聚焦|面向|提供|从事)[^。！？!?；;]{0,80}(?:产品|服务|解决方案|平台|技术)/.test(compact);
  return !companyDefinition || text.indexOf("融资") < text.search(/(?:是|为)一家|专注|聚焦|面向|提供|从事/);
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = { buildCanonicalCompanyIntro, syncCompanyStageFromFinancing };
