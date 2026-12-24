"use strict";

const { withRetry } = require("../shared/retry-core.js");
const { unwrapSearchUrl, isUsefulPublicUrl } = require("../shared/search-result-url.js");
const { createSearchEngineCapabilities } = require("./search-engine-capability.js");
const { classifySearchEngineError, createEmptySearchResultError, createSearchEngineHttpError } = require("./search-engine-error.js");
const { assertNoSearchChallenge } = require("./search-page-challenge.js");
const { normalizeSearchResultType } = require("./search-result-contract.js");

class BingBrowserSearchEngine {
  constructor({
    browserRuntime,
    baseUrl = "https://www.bing.com",
    timeoutMs = 15000,
    maxAttempts = 2,
    logger = null
  } = {}) {
    if (!browserRuntime?.withPage) throw new TypeError("browserRuntime.withPage is required");
    this.name = "bing";
    this.capabilities = createSearchEngineCapabilities({ categories: ["general", "news"], paging: true, locales: true });
    this.browserRuntime = browserRuntime;
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = positiveInt(timeoutMs, 15000);
    this.maxAttempts = positiveInt(maxAttempts, 2);
    this.logger = logger;
  }

  updateConfig(config = {}) {
    if (config.bingBaseUrl) this.baseUrl = normalizeBaseUrl(config.bingBaseUrl);
    if (config.timeoutMs) this.timeoutMs = positiveInt(config.timeoutMs, this.timeoutMs);
    if (config.maxAttempts) this.maxAttempts = positiveInt(config.maxAttempts, this.maxAttempts);
  }

  async search({ query, language = "zh-CN", category = "general", pageNo = 1, limit = 10, signal = null } = {}) {
    const layout = resolveBingLayout(category, language);
    const searchUrl = buildBingBrowserSearchUrl({
      baseUrl: this.baseUrl,
      query,
      language,
      category,
      pageNo,
      limit
    });
    const execute = withRetry(
      () => this.browserRuntime.withPage(
        (page) => searchBingPage(page, searchUrl, { timeoutMs: this.timeoutMs, limit, category, layout }),
        { signal, engine: this.name, contextOptions: buildContextOptions(language) }
      ),
      {
        maxAttempts: this.maxAttempts,
        baseDelayMs: 350,
        maxDelayMs: 1000,
        signal,
        shouldRetry: (error) => error?.name !== "AbortError" && classifySearchEngineError(error, { engine: this.name }).retryable,
        onRetry: ({ attempt, error }) => this.logger?.warn?.("Retrying Bing browser search", { attempt, error: error?.message || String(error) })
      }
    );
    const extracted = await execute();
    return {
      results: normalizeBingResults(extracted.results, searchUrl, category).slice(0, positiveInt(limit, 10)),
      suggestions: normalizeStrings(extracted.suggestions),
      metadata: { searchUrl, title: extracted.title || "" }
    };
  }
}

async function searchBingPage(page, searchUrl, { timeoutMs, limit, category, layout = "web" }) {
  page.setDefaultTimeout?.(timeoutMs);
  const response = await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const status = response?.status?.() || 200;
  if (status >= 400) throw createSearchEngineHttpError("bing", status);
  await assertNoSearchChallenge(page, "bing");
  await page.waitForSelector?.(layout === "news" ? ".news-card, .newsitem" : "#b_results", { timeout: timeoutMs, state: "attached" });
  const extracted = await page.evaluate(({ resultLimit, resultCategory, resultLayout }) => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const rowSelector = resultLayout === "news" ? ".news-card, .newsitem" : "li.b_algo";
    const results = Array.from(document.querySelectorAll(rowSelector)).slice(0, resultLimit).map((row) => {
      const titleNode = row.querySelector(resultLayout === "news" ? ".title, .news_title, h2, h3" : "h2");
      const anchor = titleNode?.closest?.("a[href]") || titleNode?.querySelector?.("a[href]") || row.querySelector(resultLayout === "news" ? "a[href]" : "h2 a");
      const snippet = row.querySelector(resultLayout === "news" ? ".snippet, .description, p" : ".b_caption p, .b_snippet, p");
      const published = row.querySelector(".news_dt, .source, .b_secondaryText");
      return {
        url: anchor?.href || "",
        title: clean(titleNode?.textContent || anchor?.textContent),
        content: clean(snippet?.textContent),
        publishedDate: clean(published?.textContent),
        category: resultCategory
      };
    });
    const suggestions = Array.from(document.querySelectorAll(".b_rs a, .b_vList a"))
      .map((node) => clean(node.textContent))
      .filter(Boolean)
      .slice(0, 10);
    return { results, suggestions, title: document.title || "" };
  }, { resultLimit: positiveInt(limit, 10), resultCategory: category, resultLayout: layout });
  if (!extracted.results?.length) throw createEmptySearchResultError("bing", extracted.title);
  return extracted;
}

function buildBingBrowserSearchUrl({ baseUrl = "https://www.bing.com", query = "", language = "zh-CN", category = "general", pageNo = 1, limit = 10 } = {}) {
  const languageTag = normalizeLanguage(language);
  const news = resolveBingLayout(category, languageTag) === "news";
  const url = new URL(news ? "/news/search" : "/search", normalizeBaseUrl(baseUrl));
  const searchQuery = category === "news" && !news ? `${String(query || "").trim()} 新闻`.trim() : String(query || "").trim();
  url.searchParams.set("q", searchQuery);
  url.searchParams.set("mkt", languageTag);
  url.searchParams.set("setlang", languageTag);
  url.searchParams.set("cc", languageTag.split("-")[1] || "US");
  url.searchParams.set("count", String(positiveInt(limit, 10)));
  url.searchParams.set("first", String(((positiveInt(pageNo, 1) - 1) * positiveInt(limit, 10)) + 1));
  if (languageTag.toLowerCase() === "en-us") url.searchParams.set("ensearch", "1");
  return url.toString();
}

function resolveBingLayout(category, language) {
  return category === "news" && !normalizeLanguage(language).toLowerCase().startsWith("zh-") ? "news" : "web";
}

function normalizeBingResults(results = [], searchUrl = "", category = "general") {
  return (Array.isArray(results) ? results : []).map((item) => {
    const url = unwrapSearchUrl(String(item?.url || ""), searchUrl);
    return {
      url,
      title: String(item?.title || url).trim(),
      content: String(item?.content || "").trim().slice(0, 2000),
      publishedDate: String(item?.publishedDate || "").trim(),
      engine: "bing",
      engines: ["bing"],
      category: item?.category === "news" ? "news" : category,
      type: normalizeSearchResultType(item?.type, item?.category === "news" ? "news" : category)
    };
  }).filter((item) => item.url && item.title && isUsefulPublicUrl(item.url));
}

function buildContextOptions(language) {
  const locale = normalizeLanguage(language);
  return {
    locale,
    extraHTTPHeaders: {
      "Accept-Language": `${locale},${locale.split("-")[0]};q=0.9`,
      DNT: "1"
    }
  };
}

function normalizeBaseUrl(value) {
  try {
    const url = new URL(String(value || "https://www.bing.com"));
    return url.origin;
  } catch {
    return "https://www.bing.com";
  }
}

function normalizeLanguage(value) {
  const language = String(value || "zh-CN").trim();
  return /^[a-z]{2}-[A-Z]{2}$/.test(language) ? language : "zh-CN";
}

function normalizeStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createBingBrowserSearchEngine(options = {}) {
  return new BingBrowserSearchEngine(options);
}

module.exports = {
  BingBrowserSearchEngine,
  buildBingBrowserSearchUrl,
  createBingBrowserSearchEngine,
  normalizeBingResults
};
