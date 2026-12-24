const test = require("node:test");
const assert = require("node:assert/strict");

const {
  blendOdrSearchResults,
  createOdrSearchService,
  dedupeOdrSearchResults
} = require("../ai/odr-search-service.js");
const { createOdrSearchRoutes, isOdrSearchRequestAllowed } = require("../routes/odr-search-routes.js");

test("odr search service mixes wiki and web results", async () => {
  const webCalls = [];
  const service = createOdrSearchService({
    crawlerService: {
      fetchConfiguredSearchInfo: async (subject, queries) => {
        webCalls.push({ subject, queries });
        return {
          pages: [{
            title: "Example funding",
            url: "https://example.com/funding",
            searchSummary: "Example AI raised Series A funding.",
            rawText: "full text"
          }]
        };
      }
    },
    wikiSearchService: {
      searchWikiEntries: async () => ({
        ok: true,
        mode: "text",
        results: [{
          entryId: "entry_1",
          title: "Example AI",
          snippet: "内部条目摘要",
          score: 80,
          method: "text"
        }]
      })
    }
  });

  const result = await service.search({ query: "Example AI funding", scope: "mixed", limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(webCalls.length, 1);
  assert.deepEqual(result.results.map((item) => item.sourceType).sort(), ["web", "wiki"]);
  assert.equal(result.results.some((item) => item.url === "wiki://entry/entry_1"), true);
  assert.equal(result.results.some((item) => item.url === "https://example.com/funding"), true);
});

test("odr search service uses US crawler for US region", async () => {
  const calls = [];
  const service = createOdrSearchService({
    crawlerService: {
      fetchConfiguredSearchInfo: async () => {
        calls.push("cn");
        return { pages: [] };
      }
    },
    usCrawlerService: {
      fetchConfiguredSearchInfo: async () => {
        calls.push("us");
        return { pages: [{ title: "US", url: "https://example.com/us", searchSnippet: "us funding" }] };
      }
    }
  });

  const result = await service.search({ query: "US funding", region: "us", scope: "web" });

  assert.deepEqual(calls, ["us"]);
  assert.equal(result.results[0].url, "https://example.com/us");
});

test("odr search service can require strict company matching", async () => {
  const calls = [];
  const service = createOdrSearchService({
    crawlerService: {
      fetchConfiguredSearchInfo: async () => {
        calls.push("generic");
        return { pages: [] };
      },
      fetchCompanyInfoByQueries: async (subject) => {
        calls.push(`company:${subject}`);
        return { pages: [{ title: "基流科技", url: "https://example.com/infrawaves", searchSummary: "基流科技递表" }] };
      }
    }
  });

  const result = await service.search({
    query: "基流科技 港股 IPO",
    subject: "基流科技",
    scope: "web",
    strictSubjectMatch: true
  });

  assert.deepEqual(calls, ["company:基流科技"]);
  assert.equal(result.results[0].url, "https://example.com/infrawaves");
});

test("dedupeOdrSearchResults keeps highest confidence result per URL", () => {
  const results = dedupeOdrSearchResults([
    { title: "A", url: "https://example.com/a", confidence: 0.2 },
    { title: "A better", url: "https://example.com/a", confidence: 0.9 },
    { title: "B", url: "https://example.com/b", confidence: 0.5 }
  ], 10);

  assert.equal(results.length, 2);
  assert.equal(results[0].title, "A better");
});

test("mixed ODR search preserves local Wiki results when web scores are higher", () => {
  const results = blendOdrSearchResults([
    { title: "Internal", url: "wiki://entry/e1", sourceType: "wiki", confidence: 0.01 },
    { title: "Web 1", url: "https://example.com/1", sourceType: "web", confidence: 0.99 },
    { title: "Web 2", url: "https://example.com/2", sourceType: "web", confidence: 0.98 },
    { title: "Web 3", url: "https://example.com/3", sourceType: "web", confidence: 0.97 }
  ], 2, "mixed");

  assert.deepEqual(results.map(({ sourceType }) => sourceType), ["wiki", "web"]);
});

test("odr search route requires token for external requests", async () => {
  const route = createOdrSearchRoutes({
    json: async (res, payload, status = 200) => {
      res.statusCode = status;
      res.body = payload;
    },
    readBodyJson: async () => ({ query: "Example AI" }),
    odrSearchService: { search: async () => ({ ok: true, results: [] }) },
    internalApiToken: "secret"
  });
  const blocked = {};
  await route.handle({ method: "POST", headers: {}, socket: { remoteAddress: "8.8.8.8" } }, blocked, new URL("http://localhost/api/odr/search"));
  assert.equal(blocked.statusCode, 403);

  const allowed = {};
  await route.handle({ method: "POST", headers: { authorization: "Bearer secret" }, socket: { remoteAddress: "8.8.8.8" } }, allowed, new URL("http://localhost/api/odr/search"));
  assert.equal(allowed.statusCode, 200);
});

test("odr search auth allows local requests", () => {
  assert.equal(isOdrSearchRequestAllowed({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }, ""), true);
  assert.equal(isOdrSearchRequestAllowed({
    socket: { remoteAddress: "127.0.0.1" },
    headers: { "x-forwarded-for": "8.8.8.8", "x-forwarded-proto": "https" }
  }, ""), false);
  assert.equal(isOdrSearchRequestAllowed({ socket: { remoteAddress: "8.8.8.8" }, headers: {} }, ""), false);
});

test("odr search validates queries, normalizes scopes and tolerates unavailable providers", async () => {
  const service = createOdrSearchService();
  assert.deepEqual(await service.search({}), { ok: false, error: "query is required", results: [] });
  let result = await service.search({ subject: " topic ", scope: "invalid", region: "china", limit: "bad" });
  assert.equal(result.ok, true);
  assert.equal(result.query, "topic");
  assert.equal(result.scope, "mixed");
  assert.equal(result.region, "cn");
  assert.deepEqual(result.results, []);

  result = await service.search({ query: "topic", scope: "wiki", region: "overseas", limit: 0 });
  assert.equal(result.region, "us");
  assert.deepEqual(result.results, []);
});

test("odr search maps wiki and web field fallbacks and isolates provider failures", async () => {
  const calls = [];
  const service = createOdrSearchService({
    crawlerService: { fetchConfiguredSearchInfo: async (subject, _queries, options) => {
      calls.push({ subject, options });
      return { pages: [
        { url: "https://one.test", rawText: "full body", date: "2026-01", query: "custom", section: "news", scope: "global" },
        { title: "No URL", searchSnippet: "snippet", publishedAt: "2026", intent: "funding" }
      ] };
    } },
    wikiSearchService: { searchWikiEntries: async () => ({
      mode: "fallback",
      results: [
        { id: "e1", sourceTitle: "Wiki Source", summary: "summary", score: 999, type: "公司" },
        { entryId: "e2", title: "Low", score: -10 }
      ]
    }) }
  });
  const result = await service.search({ query: "q", subject: " Subject ", minParsedTextLength: 0, scope: "mixed", limit: 20 });
  assert.equal(calls[0].subject, "Subject");
  assert.equal(calls[0].options.minParsedTextLength, 120);
  assert.equal(result.results[0].confidence, 1);
  assert.equal(result.results[0].url, "wiki://entry/e1");
  assert.equal(result.results.some(({ url }) => url === "wiki://entry/e2"), true);
  assert.equal(result.results.some(({ title }) => title === "https://one.test"), true);
  assert.equal(result.results.some(({ snippet }) => snippet === "snippet"), true);

  const partial = createOdrSearchService({
    crawlerService: { fetchConfiguredSearchInfo: async () => { throw new Error("web down"); } },
    wikiSearchService: { searchWikiEntries: async () => ({ results: [{ entryId: "e1", title: "kept" }] }) }
  });
  assert.deepEqual((await partial.search({ query: "q" })).results.map(({ title }) => title), ["kept"]);
});

test("odr result dedupe covers title keys, normalization and limit bounds", () => {
  const results = dedupeOdrSearchResults([
    { title: " Same  Title ", summary: " summary ", sourceType: "", confidence: "bad", metadata: "invalid" },
    { title: "Same Title", searchSummary: "better", confidence: 0.8 },
    { url: " https://b.test ", publishedAt: " 2026 ", confidence: 2, metadata: { provider: "x" } },
    { title: "negative", confidence: -1 },
    {}
  ], -2);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, "https://b.test");
  assert.equal(results[0].confidence, 1);
  assert.equal(results[0].publishedAt, "2026");
  assert.deepEqual(dedupeOdrSearchResults(null, "bad"), []);
});
