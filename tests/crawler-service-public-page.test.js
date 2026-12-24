const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { extractPublishedAt } = require("../crawler/public-page-fetcher.js");

function createService(overrides = {}) {
  return createCrawlerService({
    companySearchIntents: [],
    minParsedTextLength: 20,
    defaultSearchTimeoutMs: 1000,
    noEvidenceText: "无证据",
    cleanPublicPageText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
    searchLimits: overrides.searchLimits,
    webContentExtractor: overrides.webContentExtractor,
    appendAuditEvent: overrides.appendAuditEvent || (async () => {}),
    getCrawlerConfig: overrides.getCrawlerConfig || (() => ({ provider: "chromium", chromiumSearchBaseUrl: "http://127.0.0.1:8090" })),
    getWebSearchConfig: overrides.getWebSearchConfig || null,
    crawlerRuntimeConfig: overrides.crawlerRuntimeConfig || (() => ({})),
    configuredSearchProvider: overrides.configuredSearchProvider,
    publicPageHostLimiter: overrides.publicPageHostLimiter,
    resolvePublicHostname: overrides.resolvePublicHostname || (async () => ["8.8.8.8"]),
    throwIfAborted: () => {},
    isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });
}


test("fetchPublicPage falls back when Crawl4AI text is noisy", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    text: async () => "<html><title>干净正文</title><article>测试公司是一家企业服务公司，主要提供数据平台产品。</article></html>"
  });
  try {
    const service = createService({
      webContentExtractor: {
        extractUrl: async () => ({
          ok: true,
          engine: "crawl4ai",
          title: "脏页面",
          text: "测试公司 ](javascript:; ) url=https%3A%2F%2Fexample.com 新浪首页 新闻 体育 财经",
          markdown: "测试公司 ](javascript:; ) url=https%3A%2F%2Fexample.com 新浪首页 新闻 体育 财经",
          candidates: [{ engine: "crawl4ai", ok: true, length: 80 }]
        }),
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "干净正文",
          text: "测试公司是一家企业服务公司，主要提供数据平台产品。",
          markdown: "测试公司是一家企业服务公司，主要提供数据平台产品。",
          candidates: [{ engine: "readability", ok: true, length: 28 }]
        })
      }
    });

    const page = await service.fetchPublicPage("https://example.com/news");

    assert.equal(page.extractionEngine, "readability");
    assert.match(page.text, /数据平台产品/);
    assert.doesNotMatch(page.text, /javascript|url=https|新浪首页/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage preserves publication date from HTML metadata", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    text: async () => '<html><head><meta property="article:published_time" content="2026-05-28T09:00:00Z"></head><body><article>Company raised a large Series H financing round.</article></body></html>'
  });
  try {
    const service = createService({
      webContentExtractor: {
        extractUrl: async () => ({ ok: false, text: "", markdown: "" }),
        extract: async () => ({ ok: true, engine: "readability", title: "Funding", text: "Company raised a large Series H financing round.", markdown: "Company raised a large Series H financing round." })
      }
    });
    const page = await service.fetchPublicPage("https://example.com/funding");
    assert.equal(page.publishedAt, "2026-05-28T09:00:00Z");
  } finally {
    global.fetch = originalFetch;
  }
});

test("publication date extraction supports escaped application payloads", () => {
  const html = '<script>self.__next_f.push([1,"{\\"publishedOn\\":\\"2026-05-28T17:13:20.706Z\\"}"])</script>';
  assert.equal(extractPublishedAt(html), "2026-05-28T17:13:20.706Z");
});

test("fetchPublicPage treats Crawl4AI page timeout as page failure and falls back", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    text: async () => "<html><title>备用正文</title><article>测试公司提供企业知识库和数据平台产品。</article></html>"
  });
  try {
    const service = createCrawlerService({
      companySearchIntents: [],
      minParsedTextLength: 20,
      defaultSearchTimeoutMs: 1000,
      noEvidenceText: "无证据",
      cleanPublicPageText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
      searchLimits: { pageFetchTimeoutMs: 10 },
      webContentExtractor: {
        extractUrl: async () => {
          const error = new Error("This operation was aborted");
          error.name = "AbortError";
          throw error;
        },
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "备用正文",
          text: "测试公司提供企业知识库和数据平台产品。",
          markdown: "测试公司提供企业知识库和数据平台产品。"
        })
      },
      appendAuditEvent: async () => {},
      getCrawlerConfig: () => ({ provider: "chromium", chromiumSearchBaseUrl: "http://127.0.0.1:8090" }),
      resolvePublicHostname: async () => ["8.8.8.8"],
      throwIfAborted: () => {},
      isAbortError: (error) => error?.name === "AbortError" || /aborted/i.test(String(error?.message || "")),
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const page = await service.fetchPublicPage("https://example.com/company");

    assert.equal(page.extractionEngine, "readability");
    assert.match(page.text, /企业知识库和数据平台产品/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage retries empty page reads before giving up", async () => {
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  const events = [];
  global.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      text: async () => "<html><title>空页面</title></html>"
    };
  };
  try {
    const service = createService({
      searchLimits: { pageFetchMaxAttempts: 3, pageFetchRetryDelayMs: 1 },
      appendAuditEvent: async (type, detail) => events.push({ type, detail }),
      webContentExtractor: {
        extractUrl: async () => ({ ok: false, text: "", markdown: "" }),
        extract: async () => ({ ok: true, engine: "readability", title: "空页面", text: "", markdown: "" })
      }
    });

    const page = await service.fetchPublicPage("https://example.com/empty");

    assert.equal(fetchCalls, 3);
    assert.equal(page.text.length < 20, true);
    assert.equal(events.filter((event) => event.type === "company.fetch.retry").length, 2);
    assert.equal(events.at(-1).type, "company.fetch.give_up");
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage does not retry terminal HTTP failures and caches the URL briefly", async () => {
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  const events = [];
  global.fetch = async () => {
    fetchCalls += 1;
    return { ok: false, status: 403, text: async () => "" };
  };
  try {
    const service = createService({
      searchLimits: {
        pageFetchMaxAttempts: 3,
        pageFetchRetryDelayMs: 1,
        pageFailureCacheTtlMs: 60000
      },
      appendAuditEvent: async (type, detail) => events.push({ type, detail }),
      webContentExtractor: null
    });

    const first = await service.fetchPublicPage("https://blocked.example.com/company");
    const second = await service.fetchPublicPage("https://blocked.example.com/company#profile");

    assert.equal(first.error, "HTTP 403");
    assert.equal(second.cachedFailure, true);
    assert.equal(fetchCalls, 1);
    assert.equal(events.filter((event) => event.type === "company.fetch.failure").length, 1);
    assert.equal(events.filter((event) => event.type === "company.fetch.retry").length, 0);
    assert.equal(events.some((event) => event.type === "company.fetch.failure_cache_hit"), true);
    assert.equal(events.at(-1).type, "company.fetch.web_search_fallback_skipped");
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage blocks private targets before static or browser fetch", async () => {
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  let browserCalls = 0;
  const events = [];
  global.fetch = async () => {
    fetchCalls += 1;
    throw new Error("private target must not be fetched");
  };
  try {
    const service = createService({
      searchLimits: {
        pageFetchMaxAttempts: 3,
        pageFetchRetryDelayMs: 1
      },
      appendAuditEvent: async (type, detail) => events.push({ type, detail }),
      webContentExtractor: {
        extractUrl: async () => {
          browserCalls += 1;
          throw new Error("private target must not reach browser rendering");
        }
      }
    });

    const page = await service.fetchPublicPage("http://169.254.169.254/latest/meta-data");

    assert.equal(page.securityBlocked, true);
    assert.equal(page.errorCode, "PUBLIC_URL_PRIVATE_ADDRESS");
    assert.equal(fetchCalls, 0);
    assert.equal(browserCalls, 0);
    assert.equal(events.filter((event) => event.type === "crawler.public_fetch.blocked").length, 1);
    assert.equal(events.filter((event) => event.type === "company.fetch.retry").length, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage limits concurrent reads from the same host and records the wait", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  const events = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  global.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).endsWith("/first")) await firstGate;
    return successfulHtmlResponse(url);
  };
  try {
    const service = createService({
      searchLimits: {
        pageFetchMaxAttempts: 1,
        pageHostMaxConcurrency: 1,
        pageHostMinStartIntervalMs: 0,
        pageHostAcquireTimeoutMs: 1000
      },
      appendAuditEvent: async (type, detail) => events.push({ type, detail }),
      webContentExtractor: null
    });

    const first = service.fetchPublicPage("https://example.com/first");
    await waitFor(() => requests.length === 1);
    const second = service.fetchPublicPage("https://example.com/second");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(requests, ["https://example.com/first"]);
    releaseFirst();
    const pages = await Promise.all([first, second]);

    assert.equal(pages.every((page) => page.text.includes("公开正文内容")), true);
    assert.deepEqual(requests, [
      "https://example.com/first",
      "https://example.com/second"
    ]);
    const throttled = events.find((event) => event.type === "crawler.public_fetch.host_throttled");
    assert.equal(throttled.detail.hostname, "example.com");
    assert.equal(throttled.detail.queueDepthAtEnqueue, 1);
  } finally {
    releaseFirst?.();
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage propagates cancellation while waiting for a host slot", async () => {
  const originalFetch = global.fetch;
  let releaseFirst;
  let fetchCalls = 0;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  global.fetch = async (url) => {
    fetchCalls += 1;
    if (String(url).endsWith("/first")) await firstGate;
    return successfulHtmlResponse(url);
  };
  try {
    const service = createService({
      searchLimits: {
        pageFetchMaxAttempts: 1,
        pageHostMaxConcurrency: 1,
        pageHostMinStartIntervalMs: 0,
        pageHostAcquireTimeoutMs: 1000
      },
      webContentExtractor: null
    });
    const controller = new AbortController();
    const first = service.fetchPublicPage("https://example.com/first");
    await waitFor(() => fetchCalls === 1);
    const waiting = service.fetchPublicPage("https://example.com/second", {
      signal: controller.signal
    });

    controller.abort();
    await assert.rejects(waiting, (error) => error?.name === "AbortError");
    assert.equal(fetchCalls, 1);
    releaseFirst();
    await first;
  } finally {
    releaseFirst?.();
    global.fetch = originalFetch;
  }
});

test("fetchPublicPage uses DeepSeek WebSearch alternatives after HTTP 403", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  const events = [];
  global.fetch = async (url) => {
    const value = String(url);
    requests.push(value);
    if (value === "https://blocked.example.com/paper") {
      return { ok: false, status: 403, text: async () => "" };
    }
    if (value === "https://api.deepseek.test/anthropic/v1/messages") {
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: "text",
            text: JSON.stringify([{
              title: "Accessible paper",
              url: "https://arxiv.org/abs/2501.12948",
              snippet: "Canonical paper source"
            }])
          }],
          usage: {}
        })
      };
    }
    if (value === "https://arxiv.org/abs/2501.12948") {
      return {
        ok: true,
        text: async () => "<html><title>Accessible paper</title><article>Canonical paper abstract and publication metadata are available from arXiv.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  };
  try {
    const service = createService({
      searchLimits: {
        pageFetchMaxAttempts: 1,
        pageFailureCacheTtlMs: 60000
      },
      appendAuditEvent: async (type, detail) => events.push({ type, detail }),
      getWebSearchConfig: () => ({
        enabled: "1",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        baseUrl: "https://api.deepseek.test/anthropic/v1/messages",
        tool: "web_search_20250305",
        maxUses: 1,
        apiKey: "test-key"
      }),
      webContentExtractor: null
    });

    const page = await service.fetchPublicPage("https://blocked.example.com/paper", {
      subject: "DeepSeek-R1 paper"
    });

    assert.equal(page.url, "https://arxiv.org/abs/2501.12948");
    assert.equal(page.originalUrl, "https://blocked.example.com/paper");
    assert.equal(page.accessFallback.provider, "deepseek");
    assert.match(page.text, /Canonical paper abstract/);
    assert.deepEqual(requests, [
      "https://blocked.example.com/paper",
      "https://api.deepseek.test/anthropic/v1/messages",
      "https://arxiv.org/abs/2501.12948"
    ]);
    assert.equal(events.some((event) => event.type === "company.fetch.web_search_fallback_success"), true);
  } finally {
    global.fetch = originalFetch;
  }
});

test("isNoisyPublicText detects navigation and encoded share urls", () => {
  const service = createService({ webContentExtractor: null });
  assert.equal(service.isNoisyPublicText("url=https%3A%2F%2Fexample.com 新浪首页 新闻 体育 财经"), true);
  assert.equal(service.isNoisyPublicText("测试公司是一家企业服务公司，主要提供数据平台产品。"), false);
});

function successfulHtmlResponse(url) {
  return {
    ok: true,
    status: 200,
    url: String(url),
    headers: { get: () => null },
    text: async () => "<html><title>公开正文</title><article>公开正文内容足够完整，可用于验证同域名抓取并发控制。</article></html>"
  };
}

async function waitFor(predicate, timeoutMs = 1000) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error("等待测试条件超时");
    await new Promise((resolve) => setImmediate(resolve));
  }
}
