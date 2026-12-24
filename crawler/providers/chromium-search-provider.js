"use strict";

const { SearchProvider } = require("./search-provider.js");

class ChromiumSearchProvider extends SearchProvider {
  constructor({
    baseUrl,
    defaultSearchTimeoutMs,
    resultLimit = 4,
    language = "zh-CN",
    categories = "general",
    fetchImpl = globalThis.fetch,
    throwIfAborted
  } = {}) {
    super({ name: "chromium-search", label: "Chromium Search" });
    this.baseUrl = baseUrl;
    this.defaultSearchTimeoutMs = defaultSearchTimeoutMs;
    this.resultLimit = resultLimit;
    this.language = language;
    this.categories = categories;
    this.supportsPaging = true;
    this.maxSearchPages = 2;
    this.fetchImpl = fetchImpl;
    this.throwIfAborted = throwIfAborted || (() => {});
  }

  async search(query, context = {}) {
    this.throwIfAborted(context.signal);
    const endpoint = buildSearchUrl(
      this.baseUrl,
      query,
      this.resultLimit,
      context.language || this.language,
      context.categories || this.categories,
      context.pageNo || 1
    );
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.defaultSearchTimeoutMs);
    try {
      const response = await this.fetchImpl(endpoint, {
        signal: mergeAbortSignals(context.signal, controller.signal),
        headers: { Accept: "application/json", "User-Agent": "EnterpriseWiki/1.0" }
      });
      if (!response.ok) throw new Error(`Chromium Search HTTP ${response.status}`);
      return normalizeChromiumSearchPayload(await response.json());
    } catch (error) {
      if (error?.name === "AbortError") {
        if (context.signal?.aborted) throw error;
        if (controller.signal.aborted) {
          throw createSearchProviderTimeoutError(query, this.defaultSearchTimeoutMs);
        }
        throw error;
      }
      throw new Error(error?.message || `Chromium Search failed for query: ${query}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function createSearchProviderTimeoutError(query, timeoutMs) {
  const error = new Error(`Chromium Search timed out after ${timeoutMs}ms for query: ${query}`);
  error.name = "SearchProviderTimeoutError";
  error.code = "SEARCH_PROVIDER_TIMEOUT";
  error.retryable = true;
  return error;
}

function createChromiumSearchProvider(options = {}) {
  return new ChromiumSearchProvider(options);
}

function buildSearchUrl(baseUrl, query, limit, language = "zh-CN", categories = "general", pageNo = 1) {
  const root = String(baseUrl || "http://127.0.0.1:8090").replace(/\/+$/, "");
  const url = new URL(root + "/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("language", language || "zh-CN");
  url.searchParams.set("categories", categories || "general");
  url.searchParams.set("safesearch", "0");
  url.searchParams.set("pageno", String(readPositiveInt(pageNo, 1)));
  url.searchParams.set("results", String(limit));
  return url.toString();
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeChromiumSearchPayload(payload) {
  const pages = toArray(payload?.results)
    .map((item) => ({
      url: item.url || item.parsed_url?.join?.("/") || "",
      title: item.title || item.url || "",
      crawledAt: new Date().toISOString(),
      searchSnippet: String(item.content || item.snippet || "").slice(0, 1000),
      rawText: "",
      fullText: false,
      engine: item.engine || "",
      engines: Array.isArray(item.engines) ? item.engines : []
    }))
    .filter((item) => item.url || item.rawText)
    .slice(0, 10);
  const urls = pages.map((page) => page.url).filter(Boolean);
  const sourceText = pages.map((page) => `${page.title || page.url}\n${page.searchSnippet || ""}`).join("\n\n");
  return {
    urls,
    pages,
    answer: String(payload?.answers?.[0] || payload?.infoboxes?.[0]?.content || ""),
    sourceText,
    text: sourceText
  };
}

function mergeAbortSignals(...signals) {
  const active = signals.filter(Boolean);
  if (!active.length) return undefined;
  if (active.length === 1) return active[0];
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of active) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
}

function toArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

module.exports = {
  ChromiumSearchProvider,
  buildSearchUrl,
  createSearchProviderTimeoutError,
  createChromiumSearchProvider,
  normalizeChromiumSearchPayload
};
