"use strict";

const {
  COMPANY_INTRO_MODULE_ORDER,
  COMPANY_INTRO_FIELD_ORDER,
  companyIntroFieldIndex
} = require("../normalizers/company-intro-rules.js");

function createCompanyIntroFactNormalizer({
  noEvidenceText, dedupeSentences, matchSourceCitations,
  splitIntroSentences, normalizeCompanyIntroLine, isCompanyIntroNoiseLine, buildIntroParagraphs
}) {
  function sortCompanyIntroFields(heading, fields) {
    const title = String(heading || "").replace(/^\d{1,2}\.\s*/, "").trim();
    const order = COMPANY_INTRO_FIELD_ORDER[title] || [];
    return fields.slice().sort((a, b) => companyIntroFieldIndex(a, order) - companyIntroFieldIndex(b, order));
  }
  const isCompanyIntroTemplateHeading = (line) => /^\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)$/.test(String(line || "").trim());
  function normalizeCompanyIntroTemplateHeading(line) {
    const value = String(line || "").trim();
    const match = value.match(/^(\d{1,2})\.\s*(.+)$/);
    if (!match) return value;
    const index = COMPANY_INTRO_MODULE_ORDER.indexOf(match[2].trim());
    return `${index === -1 ? Number(match[1]) : index + 1}. ${match[2].trim()}`;
  }
  function isMissingIntroField(line) {
    const value = String(line || "").trim();
    return !value || /^(暂无|无|无证据|未披露|未公开|未提供|待补充|不详|未知|N\/A|NA|None|null)[。.!！]?$/i.test(value)
      || /[:：]\s*(暂无|无|无证据|未披露|未公开|未提供|待补充|不详|未知|N\/A|NA|None|null)[。.!！]?$/i.test(value)
      || value.includes(noEvidenceText);
  }
  function normalizeCompanyIntroTemplateField(line, heading = "") {
    const value = String(line || "").replace(/\s+/g, " ").trim();
    if (!value || isMissingIntroField(value)) return "";
    const [label, ...rest] = value.split(/[:：]/);
    let cleanLabel = label.trim();
    let cleanValue = rest.join("：").trim();
    const headingTitle = String(heading || "").replace(/^\d{1,2}\.\s*/, "").trim();
    if ((cleanLabel === headingTitle || COMPANY_INTRO_MODULE_ORDER.includes(cleanLabel)) && /[:：]/.test(cleanValue)) {
      const [nestedLabel, ...nestedRest] = cleanValue.split(/[:：]/);
      cleanLabel = nestedLabel.trim();
      cleanValue = nestedRest.join("：").trim();
    }
    if (cleanLabel === headingTitle || COMPANY_INTRO_MODULE_ORDER.includes(cleanLabel)) cleanLabel = "";
    if (!cleanValue || isMissingIntroField(cleanValue)) return "";
    return cleanLabel ? `${cleanLabel}：${cleanValue}` : cleanValue;
  }
  function isTransactionTermsIntro(text) {
    const value = String(text || "").trim();
    if (!value) return false;
    const signals = [/受让[^。；\n]{0,80}老股/, /Key\s*Terms/i, /主要条款/, /反稀释/, /优先清算权/, /优先认购权/, /老股权利/, /回购权/, /投后估值/, /投前估值/]
      .filter((pattern) => pattern.test(value)).length;
    const templates = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
    const company = /(是一家|成立于|专注|产品|客户|营收|创始人|总部)/.test(value);
    return signals >= 2 && templates < 2 && (!company || value.search(/受让|Key\s*Terms|主要条款|反稀释|优先清算权|优先认购权|老股权利/) < 80);
  }
  function isCompanyIntroFact(sentence, title = "") {
    const value = String(sentence || "");
    const mentions = !title || value.includes(title) || /XSKY|星辰天合|公司/.test(value);
    const intro = /(是一家|成立于|成立并|总部|创始人|专注于|致力于|基于|开发|推出|产品|服务|业务|客户|覆盖|累计|市场份额|排名|领先|融资|入选|拥有|参与制定|国家级|专精特新|小巨人)/.test(value);
    const hard = /(我们建议|投资完成后|受让[^。；\n]{0,80}老股|主要条款|Key\s*Terms|反稀释|优先认购权|老股权利|优先清算权|回购权|投前估值|投后估值|购买老股|可转债|外资占比|外资比率|VIE|JV|Captable|清算|回购)/i.test(value);
    const transactionOnly = hard || /(融资背景|投资建议|交易结构|核心条款)/.test(value) && !/(是一家|成立于|专注于|基于|开发|推出|产品|客户|市场份额|排名)/.test(value);
    return mentions && intro && !transactionOnly;
  }
  function buildCompanyIntroFromSourceFacts(text, title = "") {
    const facts = splitIntroSentences(text).map((sentence) => normalizeCompanyIntroLine(sentence, title))
      .filter(Boolean).filter((sentence) => !isCompanyIntroNoiseLine(sentence)).filter((sentence) => isCompanyIntroFact(sentence, title));
    const selected = dedupeSentences(facts);
    return selected.length ? buildIntroParagraphs(selected).join("\n\n") : "";
  }
  function isSourceDumpCompanyIntro(text) {
    const value = String(text || "").trim();
    if (!value) return false;
    const sources = matchSourceCitations(value).length;
    const templates = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
    return (sources >= 2 && templates < 2 && /(记者|报道|财经APP|递表|港交所|新浪|21世纪经济报道|36氪|腾讯新闻|凤凰网)/.test(value))
      || /官网升级维护公告|系统升级中|投资者关系邮箱|业务联络邮箱/.test(value) || isTransactionTermsIntro(value);
  }
  const escapeRegExp = (value) => String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    sortCompanyIntroFields, isCompanyIntroTemplateHeading, normalizeCompanyIntroTemplateHeading,
    normalizeCompanyIntroTemplateField, isMissingIntroField, buildCompanyIntroFromSourceFacts,
    isSourceDumpCompanyIntro, isTransactionTermsIntro, isCompanyIntroFact, escapeRegExp
  };
}

module.exports = { createCompanyIntroFactNormalizer };
