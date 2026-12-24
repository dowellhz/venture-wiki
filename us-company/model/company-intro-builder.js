const {
  buildCompanyIntroDataFromSections,
  mergeCompanyIntroData,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("../../shared-company/company-intro-schema.js");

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

function sanitizeCompanyIntroOneLineData(data, { title = "" } = {}) {
  if (!data || typeof data !== "object") return {};
  const next = { ...data };
  const oneLine = cleanValue(next.oneLine?.content || "");
  if (oneLine && isFinancingNewsIntro(oneLine, { title })) {
    delete next.oneLine;
  }
  return next;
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

module.exports = { buildCanonicalCompanyIntro };
