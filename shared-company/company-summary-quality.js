"use strict";

function looksLikeTruncatedCompanySnippet(value = "", { maxLength = 260 } = {}) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || !/(?:\.{3}|…)$/.test(text)) return false;
  return text.length < maxLength;
}

function looksLikeCompanySummarySourceChrome(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/(?:编辑维护|编辑词条)\s*\d*\s*(?:项目简介|项目详情|公司简介|企业简介)/i.test(text)) return true;
  if (/(?:当前位置|网站首页|首页\s*[>»｜|]\s*(?:项目|公司|企业)|浏览次数|更新时间)\s*[:：]?/i.test(text)) return true;
  if (/(?:com|cn|net|org)\/\s*(?:编辑维护|项目简介|项目详情|公司简介|企业简介)/i.test(text)) return true;
  if (looksLikeEntityProfileChrome(text)) return true;
  return false;
}

function looksLikeCompanyWebsiteTitleChain(value = "", {
  title = "",
  companyName = ""
} = {}) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || text.length < 8) return false;
  const inspectedText = text.replace(/^(?:#{1,6}|[-*>]+)\s*/, "").trim();
  const companyNames = [title, companyName]
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  const chromePattern = /(?:公司介绍|公司简介|公司详情|产品介绍|产品中心|解决方案|新闻中心|官网|官方网站|公司官网|企业官网|有限公司官网|首页|关于我们|联系我们|网站首页|当前位置|产品详情)/g;
  const chromeMatches = inspectedText.match(chromePattern) || [];
  if (!chromeMatches.length) return false;
  const separatorCount = (inspectedText.match(/[_|｜>»]|\s[-/]\s/g) || []).length;
  const startsWithCompanyTitle = companyNames.some((name) => (
    new RegExp(`^${escapeRegExp(name)}\\s*(?:[_\\-|｜>/]|\\s-)`).test(inspectedText)
  ));
  const startsWithCompanyName = companyNames.some((name) => inspectedText.startsWith(name));
  const startsWithPageTitle = /^(?:公司介绍|公司简介|公司详情|产品介绍|产品中心|解决方案|新闻中心|官网|首页|关于我们|联系我们|产品详情)\s*(?:[_\-|｜>/]|\s-)/.test(inspectedText);
  const hasSourceTitlePrefix = /^[^。！？!?；;\n]{0,160}(?:公司介绍|公司简介|关于[^。！？!?；;\n]{0,30}|官网|官方网站)[^。！？!?；;\n]{0,160}(?:官网|官方网站|公司官网|企业官网|有限公司官网)\s*/.test(inspectedText);
  const repeatedUnseparatedChrome = startsWithCompanyName && chromeMatches.length >= 2;
  if (hasSourceTitlePrefix || repeatedUnseparatedChrome) return true;
  if ((startsWithCompanyTitle || startsWithPageTitle) && chromeMatches.length) return true;
  return separatorCount >= 2;
}

function looksLikeEntityProfileChrome(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const definitionIndex = text.search(/(?:是|为)一家|专注于|聚焦于|从事|提供/);
  const prefix = definitionIndex > 0 ? text.slice(0, definitionIndex) : text.slice(0, 220);
  const labels = [
    "股东",
    "历史股东",
    "高管",
    "执行董事",
    "监事",
    "融资次数",
    "专利数量",
    "注册资本",
    "法定代表人",
    "经营范围",
    "公司全称",
    "公司类型",
    "公司简介",
    "主营业务"
  ];
  const hitCount = labels.filter((label) => prefix.includes(label)).length;
  return hitCount >= 3;
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  looksLikeEntityProfileChrome,
  looksLikeCompanySummarySourceChrome,
  looksLikeCompanyWebsiteTitleChain,
  looksLikeTruncatedCompanySnippet
};
