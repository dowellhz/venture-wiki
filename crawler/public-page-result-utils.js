"use strict";

const { extractTitle } = require("./url-utils.js");

function buildCrawledPageResult({ parsed, crawled, crawledText, extracted, html = "" }) {
  return {
    url: crawled?.url || parsed.toString(),
    finalUrl: crawled?.finalUrl || crawled?.url || parsed.toString(),
    title: crawled?.title || extracted?.title || extractTitle(html) || parsed.hostname,
    text: crawledText,
    rawMarkdown: String(crawled?.markdown || crawledText),
    publishedAt: extractPublishedAt(html, crawled, extracted),
    statusCode: crawled?.statusCode ?? 200,
    error: crawled?.error || "",
    errorCode: crawled?.errorCode || "",
    infrastructureFailure: Boolean(crawled?.infrastructureFailure),
    fetchBlocked: Boolean(crawled?.fetchBlocked),
    extractionEngine: crawled?.engine || "crawl4ai",
    extractionQuality: crawled?.quality || 0,
    extractionCandidates: mergeExtractionCandidates(crawled, extracted)
  };
}

function buildExtractedPageResult({ parsed, html, extracted, extractedText, fallbackText, crawled }) {
  return {
    url: parsed.toString(),
    title: extracted?.title || extractTitle(html) || parsed.hostname,
    text: extractedText || fallbackText,
    rawMarkdown: String(extracted?.markdown || extractedText || fallbackText),
    publishedAt: extractPublishedAt(html, extracted, crawled),
    extractionEngine: extracted?.engine || "html-to-text",
    extractionQuality: extracted?.quality || 0,
    extractionCandidates: mergeExtractionCandidates(crawled, extracted)
  };
}

function isAcceptedPage(page = {}) {
  const text = String(page.text || page.rawMarkdown || "").trim();
  return text.length > 0
    && !page.error
    && page.quality?.verdict !== "bad"
    && page.aiAudit?.valid !== false;
}

function fallbackQuality(page = {}) {
  const text = String(page.text || page.rawMarkdown || "").trim();
  return {
    verdict: text && !page.error ? "good" : "bad",
    score: text && !page.error ? 100 : 0,
    signals: text && !page.error ? [] : ["empty_body"]
  };
}

function selectBetterFailure(staticPage = {}, renderedPage = {}) {
  const staticScore = Number(staticPage.quality?.score || 0);
  const renderedScore = Number(renderedPage.quality?.score || 0);
  return renderedScore > staticScore ? renderedPage : staticPage;
}

function stripInternalPageFields(page = {}) {
  const { rawHtml: _rawHtml, ...publicPage } = page;
  return publicPage;
}

function extractPublishedAt(html = "", ...results) {
  const metadataDate = results.map((result) => result?.metadata?.date || result?.publishedAt || result?.datePublished).find(Boolean);
  if (metadataDate) return String(metadataDate).trim();
  const source = String(html || "");
  const tags = source.match(/<(?:meta|time)\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const key = readHtmlAttribute(tag, "property") || readHtmlAttribute(tag, "name") || readHtmlAttribute(tag, "itemprop");
    if (!/^(?:article:published_time|datepublished|datecreated|publishdate|date)$/i.test(key)) continue;
    const value = readHtmlAttribute(tag, "content") || readHtmlAttribute(tag, "datetime");
    if (value) return value;
  }
  const jsonDate = source.match(/["'](?:datePublished|publishedOn)["']\s*:\s*["']([^"']+)["']/i)
    || source.match(/\\["'](?:datePublished|publishedOn)\\["']\s*:\s*\\["']([^"'\\]+)\\["']/i);
  return jsonDate?.[1] || "";
}

function readHtmlAttribute(tag = "", name = "") {
  const match = String(tag).match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return String(match?.[1] || match?.[2] || match?.[3] || "").trim();
}

function mergeExtractionCandidates(...results) {
  return results.flatMap((result) => Array.isArray(result?.candidates) ? result.candidates : []);
}

function isNoisyPublicText(text) {
  const value = String(text || "");
  if (!value.trim()) return false;
  return [
    /javascript:/i,
    /url=https?%3A/i,
    /%[0-9A-F]{2}(?:%[0-9A-F]{2}){4,}/i,
    /新浪首页|移动客户端|新浪微博|新浪新闻|新浪财经/,
    /首页\s+新闻\s+体育\s+财经\s+娱乐\s+科技/,
    /你可能感兴趣|审校[:：]|字号\s+超大\s+大\s+标准\s+小/,
    /\[\]\(\)|\]\(javascript:/
  ].some((pattern) => pattern.test(value));
}

function limitPageHtml(value, maxChars) {
  const html = String(value || "");
  const limit = Number(maxChars);
  if (!Number.isFinite(limit) || limit <= 0 || html.length <= limit) {
    return { value: html, truncated: false, originalLength: html.length };
  }
  return { value: html.slice(0, limit), truncated: true, originalLength: html.length };
}

module.exports = {
  buildCrawledPageResult,
  buildExtractedPageResult,
  extractPublishedAt,
  fallbackQuality,
  isAcceptedPage,
  isNoisyPublicText,
  limitPageHtml,
  selectBetterFailure,
  stripInternalPageFields
};
