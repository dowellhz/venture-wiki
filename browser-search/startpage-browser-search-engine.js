"use strict";

const { withRetry } = require("../shared/retry-core.js");
const { unwrapSearchUrl, isUsefulPublicUrl } = require("../shared/search-result-url.js");
const { createSearchEngineCapabilities } = require("./search-engine-capability.js");
const {
  classifySearchEngineError,
  createEmptySearchResultError,
  createSearchEngineHttpError,
  createUnsupportedSearchError
} = require("./search-engine-error.js");
const { assertNoSearchChallenge } = require("./search-page-challenge.js");
const { normalizeSearchResultType } = require("./search-result-contract.js");

class StartpageBrowserSearchEngine {
  constructor({
    browserRuntime,
    baseUrl = "https://www.startpage.com",
    timeoutMs = 15000,
    maxAttempts = 2,
    logger = null
  } = {}) {
    if (!browserRuntime?.withPage) throw new TypeError("browserRuntime.withPage is required");
    this.name = "startpage";
    this.supportedCategories = ["general"];
    this.capabilities = createSearchEngineCapabilities({ categories: this.supportedCategories, paging: true, locales: true });
    this.browserRuntime = browserRuntime;
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = positiveInt(timeoutMs, 15000);
    this.maxAttempts = positiveInt(maxAttempts, 2);
    this.logger = logger;
  }

  updateConfig(config = {}) {
    if (config.startpageBaseUrl) this.baseUrl = normalizeBaseUrl(config.startpageBaseUrl);
    if (config.timeoutMs) this.timeoutMs = positiveInt(config.timeoutMs, this.timeoutMs);
    if (config.maxAttempts) this.maxAttempts = positiveInt(config.maxAttempts, this.maxAttempts);
  }

  async search({ query, language = "zh-CN", category = "general", pageNo = 1, limit = 10, signal = null } = {}) {
    if (category !== "general") throw createUnsupportedSearchError(this.name, `category: ${category}`);
    const searchUrl = buildStartpageBrowserSearchUrl({ baseUrl: this.baseUrl, query, language, pageNo });
    const execute = withRetry(
      () => this.browserRuntime.withPage(
        (page) => searchStartpagePage(page, searchUrl, { timeoutMs: this.timeoutMs, limit, category }),
        { signal, engine: this.name, contextOptions: buildContextOptions(language) }
      ),
      {
        maxAttempts: this.maxAttempts,
        baseDelayMs: 350,
        maxDelayMs: 1000,
        signal,
        shouldRetry: (error) => error?.name !== "AbortError" && classifySearchEngineError(error, { engine: this.name }).retryable,
        onRetry: ({ attempt, error }) => this.logger?.warn?.("Retrying Startpage browser search", { attempt, error: error?.message || String(error) })
      }
    );
    const extracted = await execute();
    return {
      results: normalizeStartpageResults(extracted.results, searchUrl, category).slice(0, positiveInt(limit, 10)),
      suggestions: normalizeStrings(extracted.suggestions),
      metadata: { searchUrl: extracted.searchUrl || searchUrl, title: extracted.title || "" }
    };
  }
}

async function searchStartpagePage(page, searchUrl, { timeoutMs, limit, category }) {
  page.setDefaultTimeout?.(timeoutMs);
  const response = await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const status = response?.status?.() || 200;
  if (status >= 400) throw createSearchEngineHttpError("startpage", status);
  await assertNoSearchChallenge(page, "startpage");
  await page.waitForSelector?.(".result [data-testid='gl-title-link'], .result .result-title", { timeout: timeoutMs, state: "attached" });
  const extracted = await page.evaluate(({ resultLimit, resultCategory }) => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const results = Array.from(document.querySelectorAll(".result")).slice(0, resultLimit).map((row) => {
      const anchor = row.querySelector("[data-testid='gl-title-link'][href], a.result-title[href]");
      const snippet = row.querySelector("p.description, .description");
      const published = row.querySelector("time, [data-testid='result-date'], .result-date");
      return {
        url: anchor?.href || "",
        title: clean(anchor?.innerText || anchor?.textContent),
        content: clean(snippet?.innerText || snippet?.textContent),
        publishedDate: clean(published?.innerText || published?.textContent),
        category: resultCategory
      };
    });
    const suggestions = Array.from(document.querySelectorAll("[data-testid='related-search'] a, .related-searches a"))
      .map((node) => clean(node.innerText || node.textContent))
      .filter(Boolean)
      .slice(0, 10);
    return { results, suggestions, title: document.title || "", searchUrl: location.href };
  }, { resultLimit: positiveInt(limit, 10), resultCategory: category });
  if (!extracted.results?.length) throw createEmptySearchResultError("startpage", extracted.title);
  return extracted;
}

function buildStartpageBrowserSearchUrl({ baseUrl = "https://www.startpage.com", query = "", language = "zh-CN", pageNo = 1 } = {}) {
  const url = new URL("/sp/search", normalizeBaseUrl(baseUrl));
  url.searchParams.set("query", String(query || "").trim());
  url.searchParams.set("language", startpageLanguage(language));
  url.searchParams.set("lui", startpageLanguage(language));
  const page = positiveInt(pageNo, 1);
  if (page > 1) url.searchParams.set("page", String(page));
  return url.toString();
}

function normalizeStartpageResults(results = [], searchUrl = "", category = "general") {
  return (Array.isArray(results) ? results : []).map((item) => {
    const url = unwrapSearchUrl(String(item?.url || ""), searchUrl);
    return {
      url,
      title: String(item?.title || url).trim(),
      content: String(item?.content || "").trim().slice(0, 2000),
      publishedDate: String(item?.publishedDate || "").trim(),
      engine: "startpage",
      engines: ["startpage"],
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
    return new URL(String(value || "https://www.startpage.com")).origin;
  } catch {
    return "https://www.startpage.com";
  }
}

function normalizeLanguage(value) {
  const language = String(value || "zh-CN").trim();
  return /^[a-z]{2}-[A-Z]{2}$/.test(language) ? language : "zh-CN";
}

function startpageLanguage(value) {
  return normalizeLanguage(value).toLowerCase().startsWith("zh-") ? "simplified-chinese" : "english";
}

function normalizeStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createStartpageBrowserSearchEngine(options = {}) {
  return new StartpageBrowserSearchEngine(options);
}

module.exports = {
  StartpageBrowserSearchEngine,
  buildStartpageBrowserSearchUrl,
  createStartpageBrowserSearchEngine,
  normalizeStartpageResults
};
