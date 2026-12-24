const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createConfiguredCrawlerService: createService,
  createUsConfiguredSearchProvider,
  withMockedFetch
} = require("./helpers/crawler-configured-search-fixtures.js");

test("fetchConfiguredSearchInfo uses ensearch Bing directly for US radar", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  const auditEvents = [];
  const discoveredUrls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1")) {
      throw new Error("US radar should not call local search");
    }
    if (value.startsWith("https://cn.bing.com/search")) {
      return {
        ok: true,
        text: async () => '<html><body><ol><li class="b_algo"><a href="https://example.com/omen-ai-funding">Omen AI raises Series A</a></li></ol></body></html>'
      };
    }
    if (value === "https://example.com/omen-ai-funding") {
      return {
        ok: true,
        text: async () => "<html><title>Omen AI raises Series A</title><article>Omen AI raised a Series A to monitor chip coolant and prevent bacterial outbreaks in data centers.</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        searchLanguage: "en-US",
        searchCategories: "general,news"
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider({ appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload }) }),
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "Omen AI raises Series A",
          text: "Omen AI raised a Series A to monitor chip coolant and prevent bacterial outbreaks in data centers.",
          markdown: "Omen AI raised a Series A to monitor chip coolant and prevent bacterial outbreaks in data centers."
        })
      },
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
    });

    const result = await service.fetchConfiguredSearchInfo("Omen AI Inc.", [
      { section: "融资", query: "Omen AI raised Series A funding" }
    ], {
      onSearchCandidatesDiscovered: async (pages) => {
        discoveredUrls.push(...pages.map((page) => page.url));
      }
    });

    assert.deepEqual(result.urls, ["https://example.com/omen-ai-funding"]);
    assert.deepEqual(discoveredUrls, ["https://example.com/omen-ai-funding"]);
    assert.match(result.sourceText, /Omen AI raised a Series A/);
    assert.equal(calls.some((url) => url.startsWith("http://127.0.0.1")), false);
    assert.ok(calls.some((url) => url.startsWith("https://cn.bing.com/search") && url.includes("ensearch=1")));
    assert.deepEqual(result.providers, ["BingDirect"]);
    const fallbackAudit = auditEvents.find(({ event }) => event === "crawler.configured_search.bing_fallback");
    assert.ok(fallbackAudit);
    assert.equal(fallbackAudit.payload.urls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchCompanyPublicInfo uses direct English Bing for English company ingest", async () => {
  const calls = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1")) {
      throw new Error("English company ingest should not call Chromium Search");
    }
    if (value.startsWith("https://cn.bing.com/search")) {
      return {
        ok: true,
        text: async () => '<html><body><ol><li class="b_algo"><a href="https://example.com/adaptive-ai">Adaptive AI company profile</a></li></ol></body></html>'
      };
    }
    if (value === "https://example.com/adaptive-ai") {
      return {
        ok: true,
        text: async () => "<html><title>Adaptive AI company profile</title><article>Adaptive AI builds enterprise agents and raised funding from venture investors.</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  }, async () => {
    const service = createService({
      companySearchIntents: [{ key: "overview", query: "{company} company profile" }],
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "company_ingest_english",
        startupSiteEnabled: "0",
        directBingBaseUrls: ["https://cn.bing.com"]
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider({
        configuredScopes: ["company_ingest_english"]
      }),
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "Adaptive AI company profile",
          text: "Adaptive AI builds enterprise agents and raised funding from venture investors.",
          markdown: "Adaptive AI builds enterprise agents and raised funding from venture investors."
        })
      }
    });

    const result = await service.fetchCompanyPublicInfo("Adaptive AI");

    assert.deepEqual(result.urls, ["https://example.com/adaptive-ai"]);
    assert.deepEqual(result.providers, ["BingDirect"]);
    assert.equal(calls.some((url) => url.startsWith("http://127.0.0.1")), false);
    assert.ok(calls.some((url) => url.includes("ensearch=1") && url.includes("setlang=en-US")));
  });
});
test("fetchConfiguredSearchInfo emits US radar search debug audit when enabled", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  const auditEvents = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("https://cn.bing.com/search")) {
      return {
        ok: true,
        text: async () => [
          "<html><body><ol>",
          '<li class="b_algo"><a href="https://zhidao.baidu.com/question/1">无关中文页面</a></li>',
          '<li class="b_algo"><a href="https://example.com/sail-research-funding">Sail Research raises funding</a></li>',
          "</ol></body></html>"
        ].join("")
      };
    }
    if (value.startsWith("https://cn.bing.com/news/search")) {
      return {
        ok: true,
        text: async () => '<html><a href="https://techcrunch.com/2026/07/01/sail-research-funding">TechCrunch</a></html>'
      };
    }
    if (value === "https://example.com/sail-research-funding" || value.startsWith("https://techcrunch.com/")) {
      return {
        ok: true,
        text: async () => "<html><title>Sail Research funding</title><article>Sail Research raised an $80 million round from investors.</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        debugSearch: "1"
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider({
        appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
      }),
      webContentExtractor: {
        extract: async ({ url }) => ({
          ok: true,
          engine: "readability",
          title: url,
          text: "Sail Research raised an $80 million round from investors.",
          markdown: "Sail Research raised an $80 million round from investors."
        })
      },
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
    });

    const result = await service.fetchConfiguredSearchInfo("Sail Research", [
      { key: "funding", section: "funding_event", query: "\"Sail Research\" $80 million funding" }
    ]);

    assert.ok(result.urls.some(value => value === "https://example.com/sail-research-funding"));
    assert.ok(calls.some((url) => url.startsWith("https://cn.bing.com/news/search")));
    const debugAudit = auditEvents.find(({ event }) => event === "crawler.us_company_radar.search_debug");
    assert.ok(debugAudit);
    assert.equal(debugAudit.payload.subject, "Sail Research");
    assert.equal(debugAudit.payload.selectedUrls, 2);
    assert.equal(debugAudit.payload.attempts.length, 1);
    assert.equal(debugAudit.payload.attempts[0].searchPages, 2);
    assert.equal(debugAudit.payload.attempts[0].rawResultUrls, 5);
    assert.equal(debugAudit.payload.attempts[0].acceptedWebUrls, 1);
    assert.equal(debugAudit.payload.attempts[0].acceptedNewsUrls, 1);
    assert.equal(debugAudit.payload.attempts[0].noiseFilteredUrls, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchConfiguredSearchInfo honors US radar queryLimit above eight", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, text: async () => "<html><body></body></html>" };
  };

  try {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        searchLanguage: "en-US",
        searchCategories: "general,news"
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider(),
      webContentExtractor: {
        extract: async () => ({ ok: true, engine: "readability", title: "", text: "", markdown: "" })
      }
    });
    const queries = Array.from({ length: 12 }, (_, index) => ({
      key: `q${index + 1}`,
      section: "funding_event",
      query: `Anthropic query ${index + 1}`
    }));

    await service.fetchConfiguredSearchInfo("Anthropic", queries, { queryLimit: 12, maxCandidatePages: 2 });

    const searchCalls = calls.filter((url) => url.startsWith("https://cn.bing.com/search"));
    const htmlCalls = searchCalls.filter((url) => !new URL(url).searchParams.has("format"));
    const rssCalls = searchCalls.filter((url) => new URL(url).searchParams.get("format") === "rss");
    assert.equal(htmlCalls.length, 12);
    assert.equal(rssCalls.length, 12);
    assert.ok(rssCalls.some((url) => url.includes("Anthropic+query+12")));
  } finally {
    global.fetch = originalFetch;
  }
});

test("fetchConfiguredSearchInfo honors context hydrated page limits", async () => {
  const pages = Array.from({ length: 8 }, (_, index) => ({
    url: `https://example.com/funding-${index + 1}`,
    title: `Funding page ${index + 1}`,
    rawText: `Example AI company raised funding from investors in page ${index + 1}.`,
    fullText: true
  }));
  const service = createService({
    searchLimits: { maxCandidatePages: 8, maxHydratedPages: 2, targetUsablePages: 99 },
    getCrawlerConfig: () => ({
      provider: "BingDirect",
      scope: "us_company_radar",
      startupSiteEnabled: "0"
    }),
    configuredSearchProvider: {
      label: "MockConfigured",
      shouldUseConfiguredSearch: () => true,
      fetchConfiguredSearchPages: async () => pages
    }
  });

  const result = await service.fetchConfiguredSearchInfo("Overseas startup funding discovery", [
    { key: "funding", section: "funding_event", query: "startup raised funding" }
  ], {
    maxCandidatePages: 8,
    maxHydratedPages: 5,
    targetUsablePages: 5
  });

  assert.equal(result.pages.length, 5);
  assert.deepEqual(result.urls, pages.slice(0, 5).map((page) => page.url));
});

test("fetchConfiguredSearchInfo stays disabled when no search provider is available", async () => {
  const auditEvents = [];
  const service = createService({
    getCrawlerConfig: () => ({
      provider: "BingDirect",
      scope: "us_company_radar",
      startupSiteEnabled: "0"
    }),
    appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
  });

  const result = await service.fetchConfiguredSearchInfo("Omen AI Inc.", [
    { section: "融资", query: "Omen AI raised Series A funding" }
  ]);

  assert.deepEqual(result, {
    urls: [],
    pages: [],
    text: "",
    sourceText: "",
    providers: [],
    resultProviders: []
  });
  assert.ok(auditEvents.some(({ event }) => event === "crawler.configured_search.disabled"));
  assert.equal(auditEvents.at(-1)?.event, "crawler.external_search.baseline");
});

test("Chromium configured search fetches page two only when page one is insufficient", async () => {
  const searchPages = [];
  await withMockedFetch(async (url) => {
    const requestUrl = new URL(String(url));
    if (requestUrl.hostname !== "127.0.0.1") {
      return {
        ok: true,
        text: async () => `<html><title>Adaptive AI</title><article>Adaptive AI evidence from ${requestUrl}</article></html>`
      };
    }
    const pageNo = requestUrl.searchParams.get("pageno");
    searchPages.push(pageNo);
    const suffix = pageNo === "2" ? "second" : "first";
    return {
      ok: true,
      json: async () => ({
        results: pageNo === "2"
          ? [
              { url: "https://example.com/first", title: "Adaptive AI duplicate", content: "Adaptive AI duplicate" },
              { url: "https://example.com/second", title: "Adaptive AI second", content: "Adaptive AI funding second" }
            ]
          : [{
              url: `https://example.com/${suffix}`,
              title: `Adaptive AI ${suffix}`,
              content: `Adaptive AI funding ${suffix}`
            }]
      })
    };
  }, async () => {
    const service = createService({
      searchLimits: {
        searchResultLimit: 2,
        maxCandidatePages: 2,
        maxHydratedPages: 2,
        targetUsablePages: 2
      },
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

    const result = await service.fetchConfiguredSearchInfo("Adaptive AI", [
      { key: "funding", section: "funding", query: "Adaptive AI funding" }
    ]);

    assert.deepEqual(searchPages, ["1", "2"]);
    assert.deepEqual(result.urls, [
      "https://example.com/first",
      "https://example.com/second"
    ]);
  });
});

test("Chromium configured search stops after a full first page", async () => {
  const searchPages = [];
  await withMockedFetch(async (url) => {
    const requestUrl = new URL(String(url));
    if (requestUrl.hostname !== "127.0.0.1") {
      return {
        ok: true,
        text: async () => `<html><title>Adaptive AI</title><article>Adaptive AI evidence from ${requestUrl}</article></html>`
      };
    }
    searchPages.push(requestUrl.searchParams.get("pageno"));
    return {
      ok: true,
      json: async () => ({
        results: [
          { url: "https://example.com/one", title: "Adaptive AI one", content: "Adaptive AI one" },
          { url: "https://example.com/two", title: "Adaptive AI two", content: "Adaptive AI two" }
        ]
      })
    };
  }, async () => {
    const service = createService({
      searchLimits: { searchResultLimit: 2, maxCandidatePages: 2 },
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

    await service.fetchConfiguredSearchInfo("Adaptive AI", [
      { key: "company", section: "company", query: "Adaptive AI" }
    ]);

    assert.deepEqual(searchPages, ["1"]);
  });
});
