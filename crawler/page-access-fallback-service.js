"use strict";

const { Cache } = require("../shared/cache.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { dedupePagesByUrl } = require("./crawler-utils.js");
const { isUsefulPublicUrl } = require("./url-utils.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

function createPageAccessFallbackService({
  fetchPrimaryPage,
  searchAlternativePages,
  canSearchAlternatives = null,
  appendAuditEvent,
  minParsedTextLength,
  maxAlternativePages = 3,
  fallbackCacheTtlMs = 15 * 60 * 1000,
  fallbackCache = null
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const cache = fallbackCache || new Cache({
    name: "public-page-access-fallbacks",
    ttlMs: fallbackCacheTtlMs,
    maxSize: 500
  });

  async function fetchPublicPage(url, context = {}) {
    const cacheKey = normalizeUrl(url);
    const cached = cacheKey ? cache.get(cacheKey) : undefined;
    if (cached !== undefined) return markCacheHit(cached);

    const primary = await fetchPrimaryPage(url, context);
    const blockReason = detectAccessBlock(primary);
    if (!blockReason) return primary;

    const blocked = buildBlockedResult(primary, url, blockReason);
    if (
      context.disableWebSearchFallback === true
      || typeof searchAlternativePages !== "function"
      || (typeof canSearchAlternatives === "function" && !canSearchAlternatives())
    ) {
      await recordFallbackSkipped(url, blockReason, "DeepSeek WebSearch 未启用");
      return blocked;
    }

    context.reportProgress?.({
      stage: "url-fetch-fallback",
      stageIndex: 1,
      message: "网页访问被拒绝，正在通过 DeepSeek WebSearch 查找替代来源",
      detail: String(url || "").slice(0, 500)
    });

    let candidates = [];
    try {
      candidates = await searchAlternativePages({
        url,
        page: primary,
        blockReason,
        context
      });
    } catch (error) {
      cacheBlockedResult(cacheKey, blocked);
      await audit.record("company.fetch.web_search_fallback_failure", {
        actor: "网页访问回退",
        originalUrl: url,
        trigger: blockReason,
        reason: error.message || String(error)
      });
      return blocked;
    }

    const alternatives = selectAlternativePages(candidates, url, maxAlternativePages);
    for (const candidate of alternatives) {
      const fetched = await fetchPrimaryPage(candidate.url, {
        ...context,
        disableWebSearchFallback: true
      });
      if (!isUsableAlternative(fetched, minParsedTextLength)) continue;
      const resolved = {
        ...fetched,
        originalUrl: url,
        accessFallback: {
          provider: "deepseek",
          trigger: blockReason,
          searchResultUrl: candidate.url
        }
      };
      if (cacheKey) cache.set(cacheKey, resolved);
      await audit.record("company.fetch.web_search_fallback_success", {
        actor: "网页访问回退",
        originalUrl: url,
        fallbackUrl: fetched.url || candidate.url,
        trigger: blockReason,
        provider: "deepseek"
      });
      return resolved;
    }

    cacheBlockedResult(cacheKey, blocked);
    await audit.record("company.fetch.web_search_fallback_failure", {
      actor: "网页访问回退",
      originalUrl: url,
      trigger: blockReason,
      reason: alternatives.length ? "替代来源均未获得可用正文" : "DeepSeek WebSearch 未返回替代来源"
    });
    return blocked;
  }

  function cacheBlockedResult(cacheKey, blocked) {
    if (cacheKey) cache.set(cacheKey, blocked);
  }

  async function recordFallbackSkipped(url, blockReason, reason) {
    await audit.record("company.fetch.web_search_fallback_skipped", {
      actor: "网页访问回退",
      originalUrl: url,
      trigger: blockReason,
      reason
    });
  }

  return { fetchPublicPage };
}

function detectAccessBlock(page = {}) {
  const error = String(page.error || "").trim();
  if (/^HTTP\s+403\b/i.test(error)) return "HTTP 403";

  const text = [
    page.title,
    page.text,
    page.rawMarkdown
  ].map((value) => String(value || "")).join("\n").slice(0, 16000);
  if (!text.trim()) return "";
  const links = text.match(/https?:\/\/[^\s<>"')]+/gi) || [];
  if (links.some(link => {
    if (!URL.canParse(link)) return false;
    const { hostname, pathname } = new URL(link);
    return (hostname === "google.com" || hostname.endsWith(".google.com")) && pathname === "/sorry/index";
  })) return "Google unusual traffic challenge";
  if (/(?:我们的系统检测到.{0,80}异常流量|our systems have detected.{0,80}unusual traffic)/is.test(text)) {
    return "Google unusual traffic challenge";
  }
  if (text.length <= 4000 && /(?:403\s+forbidden|access\s+denied)/i.test(text)) return "HTTP 403 block page";
  if (text.length <= 8000 && /(?:verify you are human|人机验证)/i.test(text) && /captcha|验证码/i.test(text)) {
    return "human verification challenge";
  }
  return "";
}

function buildBlockedPageFallbackQuery({ url, page = {}, context = {} }) {
  const subject = String(
    context.fallbackSubject
    || context.subject
    || context.companyName
    || context.entryTitle
    || ""
  ).trim();
  const title = cleanBlockedTitle(page.title);
  const urlHints = extractUrlQueryHints(url);
  return [
    "查找与以下被拒绝访问网页相同内容的可公开访问替代来源。",
    "必须优先返回同一文档、同一新闻事件、论文原页、DOI、arXiv、发布机构原文或权威转载；不要返回搜索结果页，也不要仅返回相似主题。",
    subject ? `主题：${subject}` : "",
    title ? `原页面标题：${title}` : "",
    `原 URL：${String(url || "").trim()}`,
    urlHints ? `URL 线索：${urlHints}` : ""
  ].filter(Boolean).join("\n").slice(0, 1800);
}

function selectAlternativePages(pages, originalUrl, limit) {
  const original = normalizeUrl(originalUrl);
  let originalHost = "";
  try {
    originalHost = new URL(original).hostname;
  } catch {}
  return dedupePagesByUrl(pages || [])
    .filter((page) => {
      const candidate = normalizeUrl(page?.url);
      if (!candidate || candidate === original || !isUsefulPublicUrl(candidate)) return false;
      try {
        const hostname = new URL(candidate).hostname;
        return hostname !== originalHost
          && !isGoogleSearchOrChallengeUrl(candidate);
      } catch {
        return false;
      }
    })
    .slice(0, Math.max(1, Number(limit) || 1));
}

function isUsableAlternative(page = {}, minParsedTextLength = 1) {
  if (detectAccessBlock(page)) return false;
  return String(page.text || page.rawMarkdown || "").trim().length >= Math.max(1, Number(minParsedTextLength) || 1);
}

function buildBlockedResult(page, url, reason) {
  return {
    ...page,
    url: page?.url || url,
    title: "",
    text: "",
    rawMarkdown: "",
    error: reason,
    accessBlocked: true
  };
}

function markCacheHit(value = {}) {
  return { ...value, accessFallbackCacheHit: true };
}

function normalizeUrl(value) {
  return sourceUrlComparisonKey(value);
}

function extractUrlQueryHints(value) {
  try {
    const url = new URL(String(value || ""));
    return Array.from(url.searchParams.entries())
      .filter(([key, item]) => key && item)
      .slice(0, 8)
      .map(([key, item]) => `${key}=${item}`)
      .join("；")
      .slice(0, 600);
  } catch {
    return "";
  }
}

function cleanBlockedTitle(value) {
  const title = String(value || "").replace(/\s+/g, " ").trim();
  return /^(?:https?:\/\/|403|access denied|forbidden)/i.test(title) ? "" : title.slice(0, 300);
}

function isGoogleSearchOrChallengeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (/^scholar\.google\./i.test(url.hostname)) return true;
    return /^(?:www\.)?google\./i.test(url.hostname)
      && /^\/(?:search|sorry|url)(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

module.exports = {
  buildBlockedPageFallbackQuery,
  createPageAccessFallbackService,
  detectAccessBlock,
  isUsableAlternative,
  selectAlternativePages
};
