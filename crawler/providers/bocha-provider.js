const { SearchProvider } = require("./search-provider.js");

class BochaProvider extends SearchProvider {
  constructor({
    apiKey = "",
    baseUrl = "https://api.bochaai.com/v1/web-search",
    defaultSearchTimeoutMs = 30000,
    resultLimit = 10,
    fetchImpl = globalThis.fetch,
    throwIfAborted = () => {}
  } = {}) {
    super({ name: "bocha", label: "Bocha" });
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.defaultSearchTimeoutMs = defaultSearchTimeoutMs;
    this.resultLimit = resultLimit;
    this.fetchImpl = fetchImpl;
    this.throwIfAborted = throwIfAborted;
  }

  async search(query, context = {}) {
    const {
      apiKey,
      baseUrl,
      defaultSearchTimeoutMs,
      resultLimit,
      fetchImpl,
      throwIfAborted
    } = this;
    throwIfAborted(context.signal);
    const token = String(apiKey || "").trim();
    if (!token) throw new Error("Bocha API Key 未配置");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), defaultSearchTimeoutMs);
    const signal = mergeAbortSignals(context.signal, controller.signal);
    try {
      const response = await fetchImpl(String(baseUrl || "https://api.bochaai.com/v1/web-search"), {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          query: String(query || "").trim(),
          count: Math.max(1, Math.min(20, Number(resultLimit) || 10)),
          freshness: "noLimit",
          summary: true
        })
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`Bocha HTTP ${response.status}: ${text.slice(0, 300)}`);
      return normalizeBochaPayload(JSON.parse(text));
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      throw new Error(error?.message || `Bocha failed for query: ${query}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function createBochaProvider(options = {}) {
  return new BochaProvider(options);
}

function normalizeBochaPayload(payload = {}) {
  const rawItems = collectBochaItems(payload);
  const pages = rawItems
    .map((item) => normalizeBochaItem(item))
    .filter((item) => item.url || item.rawText)
    .slice(0, 20);
  const urls = pages.map((page) => page.url).filter(Boolean);
  const sourceText = pages.map((page) => `${page.title || page.url}\n${page.searchSnippet || page.searchSummary || ""}`).join("\n\n");
  return {
    urls,
    pages,
    answer: String(payload?.data?.answer || payload?.answer || ""),
    sourceText,
    text: sourceText
  };
}

function collectBochaItems(payload = {}) {
  const candidates = [
    payload?.data?.webPages?.value,
    payload?.data?.webPages?.results,
    payload?.data?.results,
    payload?.data?.items,
    payload?.webPages?.value,
    payload?.results,
    payload?.items
  ];
  for (const value of candidates) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

function normalizeBochaItem(item = {}) {
  const url = String(item.url || item.link || item.href || item.displayUrl || "").trim();
  const title = String(item.name || item.title || item.siteName || url || "").trim();
  const snippet = String(item.summary || item.snippet || item.description || item.content || "").trim();
  return {
    url,
    title,
    crawledAt: new Date().toISOString(),
    searchSnippet: snippet.slice(0, 1000),
    searchSummary: snippet.slice(0, 1200),
    rawText: "",
    fullText: false,
    engine: "bocha",
    engines: ["bocha"],
    siteName: item.siteName || "",
    dateLastCrawled: item.dateLastCrawled || item.datePublished || item.date || ""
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

module.exports = { BochaProvider, createBochaProvider, normalizeBochaPayload };
