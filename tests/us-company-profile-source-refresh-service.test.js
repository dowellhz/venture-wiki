const assert = require("node:assert/strict");
const test = require("node:test");

const {
  _test,
  buildExternalProfileRefreshQueries,
  createUsCompanyProfileSourceRefreshService,
  refreshUsCompanyExternalSources,
  selectExternalProfilePages
} = require("../us-company/profile-source-refresh-service.js");
const {
  createDefaultUsCompanyProfileRefreshSearchPort
} = require("../crawler/us-company-profile-refresh-search-port.js");

function createDefaultUsCompanySourceRefreshService(options = {}) {
  return createUsCompanyProfileSourceRefreshService({
    searchPort: createDefaultUsCompanyProfileRefreshSearchPort(options)
  });
}

test("US profile source refresh keeps input when collaborator is unavailable", async () => {
  const company = { id: "us_1", title: "Acme" };
  const sources = [{ url: "https://example.com/existing" }];
  assert.deepEqual(await refreshUsCompanyExternalSources(company, sources, { sourceRefreshService: {} }), {
    company,
    sources,
    addedSources: 0
  });
});

test("US profile source refresh delegates company sources and context", async () => {
  const calls = [];
  const result = await refreshUsCompanyExternalSources({ title: "Acme" }, [{ id: "s1" }], {
    context: { traceId: "trace_1" },
    sourceRefreshService: {
      refreshSources: async (payload) => {
        calls.push(payload);
        return { ...payload, addedSources: 2 };
      }
    }
  });
  assert.equal(result.addedSources, 2);
  assert.deepEqual(calls[0].context, { traceId: "trace_1" });
});

test("US profile refresh query builder handles aliases websites and empty names", () => {
  assert.deepEqual(buildExternalProfileRefreshQueries({ website: "https://acme.ai" }), []);
  const queries = buildExternalProfileRefreshQueries({ nameEn: 'Acme "AI"', website: "https://www.acme.ai/path" });
  assert.equal(queries.length, 8);
  assert.equal(queries[0].key, "official_profile");
  assert.match(queries[0].query, /^"Acme AI"/);
  assert.match(queries[0].query, /site:acme\.ai/);
  assert.match(queries.find((item) => item.key === "external_business").query, /-acme\.ai/);
  assert.equal(queries.some((item) => /Claude|OpenAI|Dario Amodei/.test(item.query)), false);

  const ambiguous = buildExternalProfileRefreshQueries({
    nameEn: "Othello",
    website: "https://www.othello.ai/",
    oneLinerEn: "AI sales coaching platform that provides real-time in-call guidance.",
    founders: ["Jared Zelman"],
    fundingAmount: "$6.85M"
  });
  assert.match(ambiguous.find((item) => item.key === "external_business").query, /"AI sales coaching platform"/);
  assert.match(ambiguous.find((item) => item.key === "external_founders").query, /"Jared Zelman"/);
  assert.match(ambiguous.find((item) => item.key === "external_funding").query, /"othello\.ai"/);
});

test("US profile page selection keeps relevant official pages and removes duplicates blocked and unrelated pages", () => {
  const acme = {
    nameEn: "Acme",
    website: "https://acme.ai",
    oneLinerEn: "fraud prevention and risk assessment platform",
    founders: ["Alex Founder"]
  };
  const pages = [
    { url: "https://acme.ai/about", title: "Acme official", rawText: "Acme publishes its official company and product information here." },
    { url: "https://example.cn/acme", title: "Acme repost" },
    { url: "https://techcrunch.com/acme?utm_source=x#top", title: "Acme funding", rawText: "Acme builds fraud prevention and risk assessment products." },
    { url: "https://techcrunch.com/acme?utm_source=y", title: "Acme duplicate" },
    { url: "https://reuters.com/other", title: "Unrelated company" },
    {
      url: "https://www.magicschool.ai/",
      title: "MagicSchool | The AI Platform for Schools",
      rawText: "MagicSchool gives educators purpose-built artificial intelligence tools."
    },
    {
      url: "https://magicschool.com/",
      title: "MagicSchool AI possible official domain",
      sourceAcquisitionStatus: "unverified_domain_hypothesis",
      rawText: ""
    },
    { url: "", title: "Acme without URL" }
  ];
  const selected = selectExternalProfilePages(acme, pages, [{ url: "https://known.com/acme" }]);
  assert.deepEqual(selected.map((page) => page.url), [
    "https://techcrunch.com/acme?utm_source=x#top",
    "https://acme.ai/about"
  ]);
  assert.deepEqual(selectExternalProfilePages({
    nameEn: "MagicSchool AI",
    website: "https://www.magicschool.ai"
  }, pages), [pages[5]]);
});

test("US profile page selection withholds Othello name collisions without identity corroboration", () => {
  const company = {
    nameEn: "Othello",
    website: "https://www.othello.ai",
    oneLinerEn: "AI sales coaching platform that provides real-time in-call guidance.",
    founders: ["Jared Zelman"],
    fundingAmount: "$6.85M"
  };
  const pages = [
    { url: "https://www.othello.ai/about", title: "Othello", rawText: "Othello real-time mission control for sales calls." },
    { url: "https://news.example/othello", title: "Othello raises funding", rawText: "Othello is a sales coaching platform founded by Jared Zelman and raised $6.85M." },
    { url: "https://www.eothello.com", title: "Othello board game", rawText: "Play Othello online with friends." },
    { url: "https://en.wikipedia.org/wiki/Othello", title: "Othello", rawText: "Othello is a tragedy written by William Shakespeare." },
    { url: "https://www.litcharts.com/lit/othello", title: "Othello Study Guide", searchSnippet: "Read the Othello study guide." }
  ];

  assert.deepEqual(selectExternalProfilePages(company, pages).map((page) => page.url), [
    "https://www.othello.ai/about",
    "https://news.example/othello"
  ]);
});

test("US profile refresh prunes earlier unverified automatic collisions only", () => {
  const company = {
    nameEn: "Othello",
    website: "https://www.othello.ai",
    oneLinerEn: "AI sales coaching platform",
    founders: ["Jared Zelman"]
  };
  const sources = [
    { id: "us_othello:manual_source_1", url: "https://www.othello.ai", text: "Othello sales coaching." },
    { id: "us_othello:source_1", url: "https://news.example/othello", text: "Othello sales coaching was founded by Jared Zelman." },
    { id: "us_othello:refresh_source_1", url: "https://en.wikipedia.org/wiki/Othello", text: "Othello is a Shakespeare tragedy." },
    { id: "us_othello:refresh_source_2", url: "https://www.eothello.com", text: "Play the Othello board game online." }
  ];
  const pruned = _test.pruneUnverifiedAutoRefreshSources(company, sources);

  assert.deepEqual(pruned.sources.map((source) => source.id), [
    "us_othello:manual_source_1",
    "us_othello:source_1"
  ]);
  assert.equal(pruned.removedUrls.size, 2);
});

test("US profile source merge normalizes metadata blocks noise and prefers additions", () => {
  const added = [{ url: "https://reuters.com/acme?utm_source=x", title: "Acme", text: "Acme funding" }];
  const existing = [
    { sourceUrl: "https://reuters.com/acme", sourceTitle: "old" },
    { sourceUrl: "https://example.cn/acme", sourceTitle: "Acme repost" },
    { sourceUrl: "", sourceTitle: "missing URL" },
    {
      sourceUrl: "https://acme.com",
      sourceTitle: "Acme possible official domain",
      sourceAcquisitionStatus: "unverified_domain_hypothesis",
      text: ""
    }
  ];
  const merged = _test.mergeUsCompanySources(existing, added);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, "Acme");
  assert.equal(merged[0].sourceType, "external_article");
});

test("US profile source material merge keeps manual sources and caps output", () => {
  const manual = { sourceTitle: "Manual memo", sourceType: "manual", text: "verified" };
  const rows = Array.from({ length: 20 }, (_, index) => ({
    sourceUrl: `https://reuters.com/acme-${index}`,
    sourceTitle: `Acme ${index}`,
    text: `Acme evidence ${index}`
  }));
  const merged = _test.mergeUsCompanySourceMaterials([manual], rows);
  assert.equal(merged.length, 16);
  assert.equal(_test.normalizeUsCompanySourceMetadata(manual).sourceStrength, "strong");
});

test("US profile source helpers normalize URLs and tolerate malformed values", () => {
  assert.equal(_test.normalizeUrl("https://Example.com/a/?utm_campaign=x#top"), "https://example.com/a");
  assert.equal(_test.normalizeUrl("NOT A URL/"), "");
  assert.equal(_test.normalizeUrl(""), "");
  assert.equal(_test.hostnameFromUrl("https://www.Acme.ai/path"), "acme.ai");
  assert.equal(_test.hostnameFromUrl("bad url"), "");
});

test("US profile page adapters preserve crawled timestamps and fallback text", () => {
  const company = { id: "us_acme" };
  const page = {
    url: "https://reuters.com/acme",
    title: "Acme funding",
    searchSnippet: "Acme snippet",
    crawledAt: "2026-07-12T00:00:00.000Z"
  };
  const source = _test.pageToUsCompanySource(company, page, 2);
  const material = _test.pageToUsCompanyMaterial(page);
  assert.match(source.id, /^us_acme:refresh_source_\d+_3$/);
  assert.equal(source.text, "Acme snippet");
  assert.equal(source.createdAt, page.crawledAt);
  assert.equal(source.sourceOrigin, "profile_source_refresh");
  assert.equal(material.extractedAt, page.crawledAt);
  assert.equal(material.sourceOrigin, "profile_source_refresh");
});

test("default US profile refresh service composes injected crawler limits and merges pages", async () => {
  const captured = {};
  const values = {
    CRAWL4AI_PYTHON: "/custom/crawl4ai",
    US_COMPANY_PROFILE_REFRESH_MAX_SEARCH_QUERIES: "3",
    US_COMPANY_PROFILE_REFRESH_MAX_CANDIDATE_PAGES: "4",
    US_COMPANY_PROFILE_REFRESH_RESULT_LIMIT: "2",
    US_COMPANY_PROFILE_REFRESH_MAX_HYDRATED_PAGES: "5",
    US_COMPANY_PROFILE_REFRESH_TARGET_USABLE_PAGES: "2",
    CRAWLER_PAGE_FETCH_TIMEOUT_MS: "7000",
    US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT: "4"
  };
  const service = createDefaultUsCompanySourceRefreshService({
    getConfigValue: (key) => values[key] || "",
    getRadarCrawlerConfig: () => ({ searchLanguage: "", directBingBaseUrls: ["https://cn.bing.com"] }),
    createExtractor: (config) => {
      captured.extractor = config;
      return { extract: async () => ({}) };
    },
    createSearchProvider: (config) => {
      captured.search = config;
      return { search: async () => [] };
    },
    createCrawler: (config) => {
      captured.crawler = config;
      return {
        fetchConfiguredSearchInfo: async (_name, _queries, context) => {
          captured.context = context;
          return {
            pages: [
              { url: "https://reuters.com/acme", title: "Acme profile", rawText: "Acme builds fraud prevention and risk assessment products." },
              { url: "https://acme.ai/about", title: "Acme", rawText: "Acme publishes its official company and product information here." },
              { url: "https://reuters.com/other", title: "Other", rawText: "unrelated" }
            ]
          };
        }
      };
    }
  });
  const result = await service.refreshSources({
    company: {
      id: "us_acme",
      title: "Acme",
      website: "https://acme.ai",
      oneLinerEn: "fraud prevention and risk assessment platform",
      sourceMaterials: []
    },
    sources: [],
    context: { traceId: "trace" }
  });
  assert.equal(captured.extractor.crawl4aiPythonPath, "/custom/crawl4ai");
  assert.equal(captured.search.maxSearchQueries, 3);
  assert.equal(captured.crawler.searchLimits.maxHydratedPages, 5);
  assert.equal(captured.crawler.getCrawlerConfig().provider, "BingDirect");
  assert.deepEqual(captured.crawler.getCrawlerConfig().directBingBaseUrls, ["https://cn.bing.com", "https://www.bing.com"]);
  assert.equal(captured.context.maxCandidatePages, 4);
  assert.equal(captured.context.requireQueryCoverage, true);
  assert.equal(captured.context.includeDomainHypotheses, true);
  assert.equal(result.addedSources, 2);
  assert.deepEqual(result.company.sourceUrls, ["https://acme.ai/about", "https://reuters.com/acme"]);
  assert.equal(result.providerPages, 3);
  assert.equal(result.searchedQueries.length, 8);
});

test("default US profile refresh forces domain hypotheses when the website is missing", async () => {
  const captured = {};
  const service = createDefaultUsCompanySourceRefreshService({
    getConfigValue: () => "",
    createExtractor: () => ({}),
    createSearchProvider: () => ({}),
    createCrawler: () => ({
      fetchConfiguredSearchInfo: async (_name, _queries, context) => {
        captured.context = context;
        return { pages: [] };
      }
    })
  });

  await service.refreshSources({ company: { id: "us_othello", title: "Othello" }, sources: [], context: {} });
  assert.equal(captured.context.includeDomainHypotheses, "always");
});

test("default US profile refresh skips crawler calls for unnamed companies", async () => {
  let fetched = false;
  const service = createDefaultUsCompanySourceRefreshService({
    getConfigValue: () => "",
    createExtractor: () => ({}),
    createSearchProvider: () => ({}),
    createCrawler: () => ({
      fetchConfiguredSearchInfo: async () => {
        fetched = true;
        return { pages: [] };
      }
    })
  });
  const result = await service.refreshSources({ company: {}, sources: [{ id: "s1" }], context: {} });
  assert.equal(fetched, false);
  assert.equal(result.addedSources, 0);
});

test("default US profile refresh abort helper rejects aborted signals", () => {
  let searchConfig;
  createDefaultUsCompanySourceRefreshService({
    getConfigValue: () => "",
    createExtractor: () => ({}),
    createSearchProvider: (config) => {
      searchConfig = config;
      return {};
    },
    createCrawler: () => ({})
  });
  assert.doesNotThrow(() => searchConfig.throwIfAborted(new AbortController().signal));
  const controller = new AbortController();
  controller.abort();
  assert.throws(() => searchConfig.throwIfAborted(controller.signal), (error) => error.name === "AbortError");
});

test("US profile source comparator covers strength type and URL tie breakers", () => {
  const strong = { url: "https://techcrunch.com/acme", title: "Acme funding" };
  const medium = { url: "https://reuters.com/acme", title: "Acme report" };
  assert(_test.compareExternalProfilePages(strong, medium) < 0);

  const press = { url: "https://acme.example/press/release", title: "Acme press", rawText: "Acme announcement" };
  const product = { url: "https://acme.example/product", title: "Acme product", rawText: "Acme product" };
  assert(_test.compareExternalProfilePages(press, product) < 0);
  assert(_test.compareExternalProfilePages(strong, press) < 0);

  const a = { url: "https://reuters.com/a", title: "Acme A" };
  const b = { url: "https://reuters.com/b", title: "Acme B" };
  assert(_test.compareExternalProfilePages(a, b) < 0);
  assert.equal(_test.compareExternalProfilePages(a, a), 0);
});

test("US profile page adapters cover generated identities titles defaults and current timestamps", () => {
  const before = Date.now();
  const source = _test.pageToUsCompanySource({ title: "Acme" }, { url: "", title: "" }, 0);
  const material = _test.pageToUsCompanyMaterial({ searchSummary: "summary" });
  assert.match(source.id, /^acme:refresh_source_\d+_1$/);
  assert.equal(source.title, "US company external source");
  assert.equal(source.sourceStrength, "weak");
  assert.equal(material.text, "summary");
  assert(Date.parse(source.createdAt) >= before);
  assert(Date.parse(material.extractedAt) >= before);
});
