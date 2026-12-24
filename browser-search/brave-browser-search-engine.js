"use strict";

const { withRetry } = require("../shared/retry-core.js");
const { unwrapSearchUrl, isUsefulPublicUrl } = require("../shared/search-result-url.js");
const { createSearchEngineCapabilities } = require("./search-engine-capability.js");
const { classifySearchEngineError, createEmptySearchResultError, createSearchEngineHttpError } = require("./search-engine-error.js");
const { assertNoSearchChallenge } = require("./search-page-challenge.js");
const { normalizeSearchResultType } = require("./search-result-contract.js");

class BraveBrowserSearchEngine {
  constructor({
    browserRuntime,
    baseUrl = "https://search.brave.com",
    timeoutMs = 15000,
    maxAttempts = 2,
    logger = null
  } = {}) {
    if (!browserRuntime?.withPage) throw new TypeError("browserRuntime.withPage is required");
    this.name = "brave";
    this.capabilities = createSearchEngineCapabilities({ categories: ["general", "news"], paging: true, locales: true });
    this.browserRuntime = browserRuntime;
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = positiveInt(timeoutMs, 15000);
    this.maxAttempts = positiveInt(maxAttempts, 2);
    this.logger = logger;
  }

  updateConfig(config = {}) {
    if (config.braveBaseUrl) this.baseUrl = normalizeBaseUrl(config.braveBaseUrl);
    if (config.timeoutMs) this.timeoutMs = positiveInt(config.timeoutMs, this.timeoutMs);
    if (config.maxAttempts) this.maxAttempts = positiveInt(config.maxAttempts, this.maxAttempts);
  }

  async search({ query, language = "zh-CN", category = "general", pageNo = 1, limit = 10, signal = null } = {}) {
    const searchUrl = buildBraveBrowserSearchUrl({
      baseUrl: this.baseUrl,
      query,
      language,
      category,
      pageNo
    });
    const execute = withRetry(
      () => this.browserRuntime.withPage(
        (page) => searchBravePage(page, searchUrl, { timeoutMs: this.timeoutMs, limit, category }),
        { signal, engine: this.name, contextOptions: buildContextOptions(language) }
      ),
      {
        maxAttempts: this.maxAttempts,
        baseDelayMs: 350,
        maxDelayMs: 1000,
        signal,
        shouldRetry: (error) => error?.name !== "AbortError" && classifySearchEngineError(error, { engine: this.name }).retryable,
        onRetry: ({ attempt, error }) => this.logger?.warn?.("Retrying Brave browser search", { attempt, error: error?.message || String(error) })
      }
    );
    const extracted = await execute();
    return {
      results: normalizeBraveResults(extracted.results, searchUrl, category).slice(0, positiveInt(limit, 10)),
      suggestions: normalizeStrings(extracted.suggestions),
      metadata: { searchUrl, title: extracted.title || "" }
    };
  }
}

async function searchBravePage(page, searchUrl, { timeoutMs, limit, category }) {
  page.setDefaultTimeout?.(timeoutMs);
  const response = await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const status = response?.status?.() || 200;
  if (status >= 400) throw createSearchEngineHttpError("brave", status);
  await assertNoSearchChallenge(page, "brave");
  await page.waitForSelector?.(".result-wrapper", { timeout: timeoutMs, state: "attached" });
  const extracted = await page.evaluate(({ resultLimit, resultCategory }) => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const results = Array.from(document.querySelectorAll(".result-wrapper")).slice(0, resultLimit).map((row) => {
      const anchor = row.querySelector("a[href]");
      const title = row.querySelector(".title");
      const snippet = row.querySelector(".generic-snippet .content, .generic-snippet, .description");
      const published = row.querySelector(".age-header, .age-snippet");
      return {
        url: anchor?.href || "",
        title: clean(title?.textContent),
        content: clean(snippet?.textContent),
        publishedDate: clean(published?.textContent).replace(/^•\s*/, ""),
        category: resultCategory
      };
    });
    const suggestions = Array.from(document.querySelectorAll(".related-query"))
      .map((node) => clean(node.textContent))
      .filter(Boolean)
      .slice(0, 10);
    return { results, suggestions, title: document.title || "" };
  }, { resultLimit: positiveInt(limit, 10), resultCategory: category });
  if (!extracted.results?.length) throw createEmptySearchResultError("brave", extracted.title);
  return extracted;
}

function buildBraveBrowserSearchUrl({ baseUrl = "https://search.brave.com", query = "", language = "zh-CN", category = "general", pageNo = 1 } = {}) {
  const languageTag = normalizeLanguage(language);
  const url = new URL(category === "news" ? "/news" : "/search", normalizeBaseUrl(baseUrl));
  url.searchParams.set("q", String(query || "").trim());
  url.searchParams.set("country", languageTag.split("-")[1].toLowerCase());
  url.searchParams.set("search_lang", languageTag.split("-")[0]);
  url.searchParams.set("ui_lang", languageTag.toLowerCase());
  if (category !== "news") url.searchParams.set("source", "web");
  if (positiveInt(pageNo, 1) > 1) url.searchParams.set("offset", String(positiveInt(pageNo, 1) - 1));
  return url.toString();
}

function normalizeBraveResults(results = [], searchUrl = "", category = "general") {
  return (Array.isArray(results) ? results : []).map((item) => {
    const url = unwrapSearchUrl(String(item?.url || ""), searchUrl);
    return {
      url,
      title: String(item?.title || url).trim(),
      content: String(item?.content || "").trim().slice(0, 2000),
      publishedDate: String(item?.publishedDate || "").trim(),
      engine: "brave",
      engines: ["brave"],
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
    return new URL(String(value || "https://search.brave.com")).origin;
  } catch {
    return "https://search.brave.com";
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

function createBraveBrowserSearchEngine(options = {}) {
  return new BraveBrowserSearchEngine(options);
}

module.exports = {
  BraveBrowserSearchEngine,
  buildBraveBrowserSearchUrl,
  createBraveBrowserSearchEngine,
  normalizeBraveResults
};
