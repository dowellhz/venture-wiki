"use strict";

const {
  looksLikeCompanySummarySourceChrome,
  looksLikeCompanyWebsiteTitleChain,
  looksLikeTruncatedCompanySnippet
} = require("../shared-company/company-summary-quality.js");
const {
  definitionSubjectMatchesCompany
} = require("../company/entry-integration-public.js");

function createEntryCompanySummaryGuard({ normalizeWikiText } = {}) {
  function buildSafeRegenerationSummary({ entry = {}, analysis = {}, selectedSections = {} } = {}) {
    const generated = normalizeWikiText(analysis.summary || "", { singleLine: true });
    if (isUsableGeneratedSummary(generated)) return generated.slice(0, 160);
    for (const candidate of [selectedSections.公司简介, selectedSections.核心业务]) {
      const summary = firstUsefulCompanyEncyclopedicSummary(candidate, { title: entry.title });
      if (summary) return summary.slice(0, 160);
    }
    const existing = normalizeWikiText(entry.summary || "", { singleLine: true });
    if (isUsableGeneratedSummary(existing)) return existing.slice(0, 160);
    return "";
  }

  function isUsableGeneratedSummary(value) {
    const text = String(value || "").trim();
    if (!text || text.length < 8) return false;
    if (looksLikeCompanyIntroTemplateDump(text)) return false;
    if (looksLikeTruncatedCompanySnippet(text)) return false;
    if (looksLikeCompanySummarySourceChrome(text)) return false;
    if (looksLikeInternalInstructionLeak(text)) return false;
    if (!/[\u4e00-\u9fa5A-Za-z0-9]/.test(text)) return false;
    if (/来源编号|当前正文快照|来源类型|当前文件未解析|browser-local|以下为系统按|生成或更新\s*sections/i.test(text)) return false;
    if (/^[\s。！？!?,，；;、.·…-]+$/.test(text)) return false;
    return true;
  }

  function looksLikeCompanyIntroTemplateDump(value) {
    const text = String(value || "").trim();
    if (!text) return false;
    const headingMatches = text.match(/(?:^|\n|\s)\d{1,2}[.、]\s*(?:一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)(?:[:：]|\s|$)/g) || [];
    if (headingMatches.length >= 2) return true;
    const withoutLeadingNoise = text.replace(/^[\s。！？!?,，；;、.·…-]+/, "");
    if (/^\d{1,2}[.、]\s*(?:一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/.test(withoutLeadingNoise)) return true;
    const fieldMatches = text.match(/(?:公司名称|成立时间|所属行业|公司阶段|官网\s*\/\s*产品链接|CEO|总部地址|创始人|核心产品|客户类型|主营业务|资金用途)[:：]/g) || [];
    if (fieldMatches.length >= 3) return true;
    return text.length > 260 && headingMatches.length >= 1;
  }

  function buildSafeCompanySummarySection({ current = "", companyIntro = "", summary = "", sections = {} } = {}) {
    const currentText = normalizeWikiText(current || "", { keepParagraphs: true });
    if (isUsableCompanySummarySection(currentText)) return currentText;
    const fromIntro = extractCompanyIntroOneLine(companyIntro);
    if (fromIntro) return fromIntro;
    if (isUsableGeneratedSummary(summary)) return summary;
    const core = firstUsefulSentence(sections.核心业务);
    return core || currentText;
  }

  function isUsableCompanySummarySection(value) {
    const text = String(value || "").trim();
    if (!isUsableGeneratedSummary(text)) return false;
    if (!looksLikeCompanyOneLineIntro(text)) return false;
    return text.length <= 220;
  }

  function looksLikeCompanyOneLineIntro(value) {
    const text = String(value || "").trim();
    if (!text) return false;
    if (text.length < 18) return false;
    if (/(是一家|为一家|是一间|为一间|专注于|聚焦|服务商|供应商|解决方案提供商|平台型企业|科技企业|高新技术企业)/.test(text)) return true;
    if (/(?:是|为)[^。！？!?；;]{0,80}(?:体系|平台|产品|工具|模型|服务)[^。！？!?；;]{0,120}(?:提供|支持|面向|覆盖)/.test(text)) return true;
    if (/提供.+(?:并推出|服务.+客户|面向.+客户|帮助.+客户|支持.+客户)/.test(text)) return true;
    return false;
  }

  function extractCompanyIntroOneLine(companyIntro = "") {
    const match = String(companyIntro || "").match(/1[.、]\s*一句话简介\s*\n+([\s\S]*?)(?:\n{2,}\s*\d+[.、]|\n\s*\d+[.、]\s*公司基本信息|$)/);
    const value = firstUsefulSentence(match?.[1] || "");
    return isUsableGeneratedSummary(value) ? value : "";
  }

  function firstUsefulSentence(value = "") {
    const text = normalizeWikiText(value || "", { keepParagraphs: false });
    const sentence = text.split(/(?<=[。！？!?；;])\s*/).find((item) =>
      isUsableGeneratedSummary(item) && !looksLikeCompanyIntroTemplateDump(item)
    );
    return sentence ? sentence.slice(0, 220) : "";
  }

  function firstUsefulCompanyIntroSentence(value = "") {
    const sentence = firstUsefulSentence(value);
    return isUsableCompanySummarySection(sentence) ? sentence : "";
  }

  function sanitizePublishedCompanySummary({ title = "", summary = "", companyIntro = "", companyIntroData = {}, sections = {} } = {}) {
    const current = normalizeWikiText(summary || "", { singleLine: true });
    if (!looksLikeNonEncyclopedicCompanySummary(current, { title })) return current;
    const candidates = [
      companyIntroData?.oneLine?.content,
      extractCompanyIntroOneLine(companyIntro),
      sections?.公司简介,
      sections?.核心业务,
      companyIntroData?.products?.content,
      companyIntroData?.positioning?.content,
      companyIntroData?.businessModel?.content
    ];
    for (const candidate of candidates) {
      const replacement = firstUsefulCompanyEncyclopedicSummary(candidate, { title });
      if (replacement) return replacement;
    }
    return current;
  }

  function firstUsefulCompanyEncyclopedicSummary(value = "", { title = "" } = {}) {
    const direct = normalizeWikiText(value || "", { singleLine: true });
    const introLine = extractCompanyIntroOneLine(value);
    const text = introLine || direct;
    if (!text) return "";
    const sentence = firstUsefulSentence(text) || text;
    const normalized = normalizeWikiText(sentence || "", { singleLine: true }).slice(0, 180);
    if (!isUsableGeneratedSummary(normalized)) return "";
    if (looksLikeCompanyIntroTemplateDump(normalized)) return "";
    if (looksLikeInternalInstructionLeak(normalized)) return "";
    if (looksLikeNonEncyclopedicCompanySummary(normalized, { title })) return "";
    if (!looksLikeCompanyOneLineIntro(normalized)) return "";
    return normalized;
  }

  function looksLikeNonEncyclopedicCompanySummary(value = "", { title = "" } = {}) {
    const text = normalizeWikiText(value || "", { singleLine: true });
    if (!text) return false;
    if (!definitionSubjectMatchesCompany(text, { title })) return true;
    if (looksLikeFinancingNewsSummary(text, { title })) return true;
    if (looksLikeWebsiteTitleChainSummary(text, { title })) return true;
    if (looksLikeSourceMetadataSummary(text)) return true;
    if (looksLikeInternalInstructionLeak(text)) return true;
    if (looksLikeCompanyIntroTemplateDump(text)) return true;
    if (looksLikeTruncatedCompanySnippet(text)) return true;
    if (looksLikeCompanySummarySourceChrome(text)) return true;
    return false;
  }

  function looksLikeFinancingNewsSummary(value = "", { title = "" } = {}) {
    const text = normalizeWikiText(value || "", { singleLine: true });
    if (!text) return false;
    const company = String(title || "").trim();
    const compact = company ? text.replace(new RegExp(escapeRegExp(company), "g"), "") : text;
    const financingHeadline = /(?:获|获得|完成|宣布|取得|拿到)[^。！？!?；;]{0,60}(?:融资|投资)|融资金额|本轮融资由|领投|跟投/.test(text);
    if (!financingHeadline) return false;
    const companyDefinition = /(?:是|为)一家[^。！？!?；;]{0,100}(?:公司|企业|服务商|供应商|平台|厂商)|(?:专注|聚焦|面向|提供|从事)[^。！？!?；;]{0,100}(?:产品|服务|解决方案|平台|技术)/.test(compact);
    if (!companyDefinition) return true;
    const financingIndex = text.search(/(?:获|获得|完成|宣布|取得|拿到)[^。！？!?；;]{0,60}(?:融资|投资)|融资金额|本轮融资由|领投|跟投/);
    const definitionIndex = text.search(/(?:是|为)一家|专注|聚焦|面向|提供|从事/);
    return financingIndex >= 0 && (definitionIndex < 0 || financingIndex < definitionIndex);
  }

  function looksLikeWebsiteTitleChainSummary(value = "", { title = "" } = {}) {
    const text = normalizeWikiText(value || "", { singleLine: true });
    return looksLikeCompanyWebsiteTitleChain(text, { title });
  }

  function looksLikeSourceMetadataSummary(value = "") {
    const text = normalizeWikiText(value || "", { singleLine: true });
    if (!text) return false;
    if (/^(?:来源|来源地址|source|url|file|browser-local)\b[:：]?/i.test(text)) return true;
    if (/(?:来源地址|browser-local:\/\/|file:\/\/|\.pdf\b|\.pptx?\b|\.docx?\b)/i.test(text) && !looksLikeCompanyOneLineIntro(text)) return true;
    return false;
  }

  function looksLikeInternalInstructionLeak(value = "") {
    const text = normalizeWikiText(value || "", { singleLine: true });
    if (!text) return false;
    return /Wiki\s*栏目预摘录|有证据的栏目不得写无证据|预抽取的关键证据|可确认信息[，,]?\s*需补充材料或人工核验|字段强证据片段|通用\s*RAG\s*正文|字段要求|当前字段组?|已清洗资料正文|系统上下文/i.test(text);
  }

  return {
    buildSafeRegenerationSummary,
    isUsableGeneratedSummary,
    looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection,
    isUsableCompanySummarySection,
    looksLikeCompanyOneLineIntro,
    extractCompanyIntroOneLine,
    firstUsefulSentence,
    firstUsefulCompanyIntroSentence,
    sanitizePublishedCompanySummary,
    firstUsefulCompanyEncyclopedicSummary,
    looksLikeNonEncyclopedicCompanySummary,
    looksLikeFinancingNewsSummary,
    looksLikeWebsiteTitleChainSummary,
    looksLikeSourceMetadataSummary,
    looksLikeInternalInstructionLeak
  };
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  createEntryCompanySummaryGuard
};
