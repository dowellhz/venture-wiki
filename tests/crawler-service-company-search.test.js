const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createSearchSummaryMaterialBuilder } = require("../crawler/crawler-search-summary-material.js");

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
    configuredSearchProvider: overrides.configuredSearchProvider,
    resolvePublicHostname: overrides.resolvePublicHostname || (async () => ["8.8.8.8"]),
    throwIfAborted: () => {},
    isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });
}

test("search summary material keeps URLs as structured page metadata only", () => {
  const service = createService();
  const text = service.buildSearchSummaryMaterialText("超导智能", [{
    title: "深圳市超导智能有限公司",
    url: "https://aiqicha.baidu.com/company_detail_32245986841617?t=0",
    searchSummary: "深圳市超导智能有限公司成立于2020年。"
  }]);

  assert.match(text, /搜索摘要：深圳市超导智能有限公司成立于2020年/);
  assert.doesNotMatch(text, /https?:|t=0|URL：/);
});

test("standalone search summary material builder omits URL query parameters", () => {
  const build = createSearchSummaryMaterialBuilder({
    hasSearchHint: (page) => Boolean(page.searchSummary),
    noEvidenceText: "待补充"
  });
  const text = build("超导智能", [{
    title: "超导智能工商信息",
    url: "https://example.com/company?id=123&t=0",
    searchSummary: "公司主体待核验。"
  }]);

  assert.match(text, /公司主体待核验/);
  assert.doesNotMatch(text, /https?:|id=123|t=0/);
});


test("company search decides page two after company relevance filtering", async () => {
  const originalFetch = global.fetch;
  const searchPages = [];
  global.fetch = async (url) => {
    const requestUrl = new URL(String(url));
    if (requestUrl.hostname === "127.0.0.1") {
      const pageNo = requestUrl.searchParams.get("pageno");
      searchPages.push(pageNo);
      return {
        ok: true,
        json: async () => ({
          results: pageNo === "2"
            ? [{ url: "https://example.com/adaptive-ai-second", title: "Adaptive AI second", content: "Adaptive AI funding evidence" }]
            : [
                { url: "https://example.com/unrelated", title: "Unrelated company", content: "Other company evidence" },
                { url: "https://example.com/adaptive-ai-first", title: "Adaptive AI first", content: "Adaptive AI company evidence" }
              ]
        })
      };
    }
    return {
      ok: true,
      text: async () => `<html><title>Adaptive AI</title><article>Adaptive AI evidence from ${requestUrl}</article></html>`
    };
  };

  try {
    const service = createService({
      searchLimits: {
        searchResultLimit: 2,
        maxCandidatePages: 2,
        maxHydratedPages: 2,
        targetUsablePages: 2
      },
      getCrawlerConfig: () => ({
        provider: "chromium",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090",
        startupSiteEnabled: "0"
      }),
      webContentExtractor: {
        extract: async (_html, { url }) => ({
          ok: true,
          engine: "readability",
          title: url,
          text: `Adaptive AI evidence from ${url}`,
          markdown: `Adaptive AI evidence from ${url}`
        })
      }
    });

    const result = await service.fetchCompanyInfoByQueries("Adaptive AI", [
      { key: "funding", section: "funding", query: "Adaptive AI funding" }
    ]);

    assert.deepEqual(searchPages, ["1", "2"]);
    assert.deepEqual(result.urls, [
      "https://example.com/adaptive-ai-first",
      "https://example.com/adaptive-ai-second"
    ]);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyInfoByQueries falls back to raw company name when expanded query has no results", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      const query = new URL(value).searchParams.get("q");
      if (query === "松延动力") {
        return {
          ok: true,
          json: async () => ({
            results: [{
              title: "公司介绍-北京松延动力科技集团股份有限公司",
              url: "https://www.noetixrobotics.com/about-us",
              content: "松延动力是专注人形与仿生机器人研发的科技企业。"
            }]
          })
        };
      }
      return { ok: true, json: async () => ({ results: [] }) };
    }
    return {
      ok: true,
      text: async () => "<html><title>松延动力</title><article>松延动力是专注人形与仿生机器人研发的科技企业，核心团队来自清北浙大等高校。</article></html>"
    };
  };

  try {
    const service = createService({
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "松延动力",
          text: "松延动力是专注人形与仿生机器人研发的科技企业，核心团队来自清北浙大等高校。",
          markdown: "松延动力是专注人形与仿生机器人研发的科技企业，核心团队来自清北浙大等高校。"
        })
      }
    });

    const result = await service.fetchCompanyInfoByQueries("松延动力", [
      { section: "融资历史", query: "松延动力 融资" }
    ]);

    assert.equal(result.urls.length, 1);
    assert.match(result.text, /人形与仿生机器人/);
    assert.ok(calls.some((url) => new URL(url).searchParams?.get?.("q") === "\"松延动力\" 融资"));
    assert.ok(calls.some((url) => new URL(url).searchParams?.get?.("q") === "松延动力"));
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyInfoByQueries uses startup site search pages directly", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return { ok: true, json: async () => ({ results: [] }) };
    }
    if (value.startsWith("https://www.36kr.com/search/articles/")) {
      return {
        ok: true,
        text: async () => '<html><body><a href="/p/123456789">拓胜医药完成新一轮融资</a></body></html>'
      };
    }
    if (value.startsWith("https://www.cyzone.cn/search")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value === "https://www.36kr.com/p/123456789") {
      return {
        ok: true,
        text: async () => "<html><title>拓胜医药完成新一轮融资</title><article>拓胜医药是一家医药研发企业，近日完成新一轮融资。</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      searchLimits: { startupSiteSearchQueryLimit: 1 },
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "拓胜医药完成新一轮融资",
          text: "拓胜医药是一家医药研发企业，近日完成新一轮融资。",
          markdown: "拓胜医药是一家医药研发企业，近日完成新一轮融资。"
        })
      }
    });

    const result = await service.fetchCompanyInfoByQueries("拓胜医药", [
      { section: "融资历史", query: "拓胜医药 融资" }
    ]);

    assert.deepEqual(result.urls, ["https://www.36kr.com/p/123456789"]);
    assert.match(result.text, /完成新一轮融资/);
    assert.ok(calls.some((url) => url === "https://www.36kr.com/search/articles/%E6%8B%93%E8%83%9C%E5%8C%BB%E8%8D%AF"));
    assert.ok(!calls.some((url) => /^(?:[^.]+\.)*itjuzi\.com$/i.test(new URL(url).hostname)));
    assert.ok(!calls.some((url) => String(url).includes("site%3A36kr") || String(url).includes("site:36kr")));
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyInfoByQueries reports startup site HTTP status in progress and audit failures", async () => {
  const originalFetch = global.fetch;
  const progressEvents = [];
  const auditEvents = [];
  global.fetch = async (url) => {
    const value = String(url);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return { ok: true, json: async () => ({ results: [] }) };
    }
    if (value.startsWith("https://www.36kr.com/search/articles/")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value.startsWith("https://www.cyzone.cn/search")) {
      return { ok: false, status: 429, text: async () => "Too Many Requests" };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      searchLimits: { startupSiteSearchQueryLimit: 1 },
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
    });

    await service.fetchCompanyInfoByQueries("拓胜医药", [
      { section: "融资历史", query: "拓胜医药 融资" }
    ], {
      reportProgress: (event) => progressEvents.push(event)
    });

    assert.equal(progressEvents.some((event) => (
      event.message === "搜索 创业邦 失败"
      && /HTTP 429/.test(event.detail)
      && /Too Many Requests|创业邦 HTTP 429/.test(event.detail)
    )), true);
    const startupAudit = auditEvents.find(({ event }) => event === "crawler.startup_site_search");
    assert.ok(startupAudit);
    assert.match(JSON.stringify(startupAudit.payload.failures), /HTTP 429/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyInfoByQueries keeps only article links from startup site search pages", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return { ok: true, json: async () => ({ results: [] }) };
    }
    if (value.startsWith("https://www.36kr.com/search/articles/")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value.startsWith("https://www.cyzone.cn/search")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value.startsWith("https://www.leiphone.com/search")) {
      return {
        ok: true,
        text: async () => [
          '<a href="/tag/智元机器人">智元机器人标签</a>',
          '<a href="/category/ai/Agibot2026.html">智元机器人完成新一轮融资</a>',
          '<a href="/category/ai/">人工智能频道</a>'
        ].join("")
      };
    }
    if (value.startsWith("https://www.pingwest.com/search/")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value.startsWith("https://cn.technode.com/")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value === "https://www.leiphone.com/category/ai/Agibot2026.html") {
      return {
        ok: true,
        text: async () => "<html><title>智元机器人完成新一轮融资</title><article>智元机器人是一家具身智能公司，完成新一轮融资。</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      searchLimits: { startupSiteSearchQueryLimit: 1 },
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "智元机器人完成新一轮融资",
          text: "智元机器人是一家具身智能公司，完成新一轮融资。",
          markdown: "智元机器人是一家具身智能公司，完成新一轮融资。"
        })
      }
    });

    const result = await service.fetchCompanyInfoByQueries("智元机器人", [
      { section: "融资历史", query: "智元机器人 融资" }
    ]);

    assert.deepEqual(result.urls, ["https://www.leiphone.com/category/ai/Agibot2026.html"]);
    assert.ok(calls.some((url) => url.startsWith("https://www.leiphone.com/search?s=")));
    assert.ok(!calls.some((url) => String(url).includes("/tag/")));
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyInfoByQueries deduplicates urls across Chromium Search and startup sites", async () => {
  const originalFetch = global.fetch;
  let articleFetches = 0;
  global.fetch = async (url) => {
    const value = String(url);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return {
        ok: true,
        json: async () => ({
          results: [{
            title: "拓胜医药完成新一轮融资",
            url: "https://www.36kr.com/p/123456789?utm_source=search",
            content: "拓胜医药是一家医药研发企业。"
          }]
        })
      };
    }
    if (value.startsWith("https://www.36kr.com/search/articles/")) {
      return {
        ok: true,
        text: async () => '<html><body><a href="/p/123456789?utm_source=search#section">拓胜医药完成新一轮融资</a></body></html>'
      };
    }
    if (value.startsWith("https://www.cyzone.cn/search")) {
      return { ok: true, text: async () => "<html><body>暂无结果</body></html>" };
    }
    if (value.startsWith("https://www.36kr.com/p/123456789")) {
      articleFetches += 1;
      return {
        ok: true,
        text: async () => "<html><title>拓胜医药完成新一轮融资</title><article>拓胜医药是一家医药研发企业，近日完成新一轮融资。</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      searchLimits: { startupSiteSearchQueryLimit: 1 },
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "拓胜医药完成新一轮融资",
          text: "拓胜医药是一家医药研发企业，近日完成新一轮融资。",
          markdown: "拓胜医药是一家医药研发企业，近日完成新一轮融资。"
        })
      }
    });

    const result = await service.fetchCompanyInfoByQueries("拓胜医药", [
      { section: "融资历史", query: "拓胜医药 融资" }
    ]);

    assert.equal(articleFetches, 1);
    assert.deepEqual(result.urls, ["https://www.36kr.com/p/123456789?utm_source=search"]);
  } finally {
    global.fetch = originalFetch;
  }
});
