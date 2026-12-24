"use strict";

const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

const { compactRadarSourcePages } = require("./auto-ingest-utils.js");

const DISCOVERY_DEFAULTS = Object.freeze({
  maxRunCandidates: 80,
  minParsedTextLength: 20,
  itjuziRssUrl: "https://www.itjuzi.com/api/telegraph.xml",
  maxSearchQueries: 4,
  maxCandidatePages: 12,
  maxHydratedPages: 6,
  extractionPageChars: 2500,
  extractionTotalChars: 12000,
  candidateSourceTextChars: 3000,
  candidateSourcePreviewChars: 800
});

function compactFinancingSearchResult(searchResult = {}, config = {}) {
  return {
    providerFailures: Array.isArray(searchResult.providerFailures) ? searchResult.providerFailures : [],
    providerWarnings: Array.isArray(searchResult.providerWarnings) ? searchResult.providerWarnings : [],
    queryResumeSupported: searchResult.queryResumeSupported === true,
    urls: Array.isArray(searchResult.urls) ? searchResult.urls.slice(0, 50) : [],
    providers: Array.isArray(searchResult.providers) ? searchResult.providers.slice(0, 12) : [],
    pages: compactRadarSourcePages(searchResult.pages || [], {
      maxPages: config.extractionMaxPages,
      maxRawTextChars: config.extractionPageChars,
      maxSearchSummaryChars: 1000,
      maxTotalRawTextChars: config.extractionTotalChars
    })
  };
}

function buildFinancingQueries(config = {}) {
  const days = config.lookbackDays || 7;
  const currentYear = Number(config.currentYear) || new Date().getFullYear();
  const subscribedQueries = (config.subscribedIndustries || []).flatMap((industry) => [
    `近${days}天 ${industry} 创业公司 融资 投资方 金额`,
    `最近${days}天 ${industry} 未上市科技企业 获融资 新闻`
  ]);
  return [
    ...subscribedQueries,
    `最近${days}天 中国 创业公司 融资 完成 AI 机器人 大模型 A轮 天使轮`,
    `近${days}天 创业公司 获融资 投资方 金额 人工智能 具身智能`,
    `最近${days}天 中国 未上市科技企业 融资 新闻 投资方 金额`,
    `近${days}天 AI 创业公司 融资 天使轮 Pre-A A轮 B轮`,
    `近${days}天 机器人 具身智能 创业公司 获融资 投资机构`,
    `近${days}天 大模型 AI Infra 数据 智能体 创业公司 融资`,
    `IT桔子 itjuzi.com 近${days}天 AI 创业公司 融资 新闻 投资方 金额`,
    `${currentYear} 创业公司 完成融资 最新 融资金额 投资方`,
    `AI创业公司 最新融资 天使轮 A轮 B轮 投资方`
  ];
}

function buildFinancingExtractionSourceText(searchResult = {}, config = {}) {
  const maxPages = Math.max(1, Number(config.extractionMaxPages || DISCOVERY_DEFAULTS.maxHydratedPages));
  const maxPageChars = Math.max(200, Number(config.extractionPageChars || DISCOVERY_DEFAULTS.extractionPageChars));
  const pages = (searchResult.pages || [])
    .filter((page) => String(page.rawText || page.searchSummary || page.title || "").trim())
    .slice(0, maxPages);
  let remainingChars = Math.max(maxPageChars, Number(config.extractionTotalChars || DISCOVERY_DEFAULTS.extractionTotalChars));
  const parts = [];
  for (const page of pages) {
    if (remainingChars <= 0) break;
    const text = String(page.rawText || page.searchSummary || "");
    const selected = text.slice(0, Math.min(maxPageChars, remainingChars));
    remainingChars -= selected.length;
    parts.push([
      `[F${parts.length + 1}] ${page.title || page.url || "融资搜索来源"}`,
      `URL：${page.url || ""}`,
      `查询：${page.query || ""}`,
      selected
    ].filter(Boolean).join("\n"));
  }
  return parts.join("\n\n");
}

function normalizeSourceUrl(value) {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

module.exports = {
  DISCOVERY_DEFAULTS,
  buildFinancingExtractionSourceText,
  buildFinancingQueries,
  compactFinancingSearchResult,
  normalizeSourceUrl
};
