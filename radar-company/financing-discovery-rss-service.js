"use strict";

const {
  candidateKey,
  hasCredibleFinancingSignal,
  isCandidateInLookback,
  normalizeFinancingCandidateFields,
  cleanCell
} = require("./auto-ingest-utils.js");
const { inferItjuziCompanyName } = require("./title-utils.js");
const { applyRadarCompanyNameNormalization } = require("./radar-company-name-normalizer.js");
const { DISCOVERY_DEFAULTS } = require("./financing-discovery-source-utils.js");

function parseItjuziRssCandidates(xml, lookbackDays, feedUrl = DISCOVERY_DEFAULTS.itjuziRssUrl, options = {}) {
  return parseRssItems(xml)
    .map((item) => itjuziItemToCandidate(item, feedUrl, options.id))
    .filter((candidate) => candidate.companyName && hasCredibleFinancingSignal(candidate) && isCandidateInLookback(candidate, lookbackDays));
}

function parseRssItems(xml) {
  return Array.from(String(xml || "").matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi))
    .map((match) => {
      const block = match[1] || "";
      return {
        title: decodeXmlContent(extractXmlTag(block, "title")),
        link: decodeXmlContent(extractXmlTag(block, "link")),
        description: decodeXmlContent(extractXmlTag(block, "description")),
        pubDate: decodeXmlContent(extractXmlTag(block, "pubDate"))
      };
    })
    .filter((item) => item.title || item.description || item.link);
}

function itjuziItemToCandidate(item, feedUrl, createId = defaultId) {
  const title = cleanCell(item.title);
  const description = cleanCell(item.description);
  const combined = `${title} ${description}`;
  if (!/(融资|投资|领投|参投|加注)/.test(combined)) return {};
  if (/(递交招股书|公开招股|提交注册|注册生效|终止|基石认购|拟收购|并购|收购)/.test(combined) && !/(融资|轮融资|战略融资|战略投资)/.test(title)) return {};
  const companyName = inferItjuziCompanyName(title, description);
  const candidate = normalizeFinancingCandidateFields({
    id: createId("financing_candidate"),
    companyName,
    financingDate: normalizeRssDate(item.pubDate),
    round: inferFinancingRound(combined),
    amount: inferFinancingAmount(combined),
    investors: "",
    industry: "",
    summary: description || title,
    sourceUrl: cleanCell(item.link) || feedUrl,
    sourceTitle: title,
    sourceText: description,
    sourceProvider: "IT桔子RSS",
    discoveredAt: new Date().toISOString()
  }, combined);
  return applyRadarCompanyNameNormalization(candidate).candidate;
}

function inferFinancingRound(text) {
  const value = cleanCell(text);
  const match = value.match(/(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|B\+轮|C\+轮|D\+轮|战略轮融资|战略融资|战略投资|股权融资|新一轮融资|首轮融资|孵化轮融资)/i);
  return cleanCell(match?.[0] || (/融资/.test(value) ? "融资" : ""));
}

function inferFinancingAmount(text) {
  const value = cleanCell(text);
  for (const match of value.matchAll(amountPattern())) {
    if (!isValuationAmountMatch(value, match)) return cleanCell(match[0] || "");
  }
  return "";
}

function amountPattern() {
  return /(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?|数(?:十|百|千)?万(?:元|人民币|美元|美金)?|数亿(?:元|人民币|美元|美金)?|亿元(?:人民币|美元|美金)?|千万级(?:人民币|元)?|未透露/gi;
}

function isValuationAmountMatch(text, match) {
  const index = Number(match.index || 0);
  const before = text.slice(Math.max(0, index - 12), index);
  const after = text.slice(index + String(match[0] || "").length, index + String(match[0] || "").length + 8);
  return /(?:投前|投后)?估值|市值/.test(before) || /估值|市值/.test(after);
}

function normalizeRssDate(value) {
  const text = cleanCell(value);
  const match = text.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (match) return `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function extractXmlTag(block, tagName) {
  const match = String(block || "").match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match?.[1] || "";
}

function decodeXmlContent(value) {
  return decodeXmlEntities(String(value || "")
    .replace(/^\s*<!\[CDATA\[/, "")
    .replace(/\]\]>\s*$/, "")
    .trim());
}

function decodeXmlEntities(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  parseItjuziRssCandidates,
  parseRssItems,
  _private: {
    candidateKey
  }
};
