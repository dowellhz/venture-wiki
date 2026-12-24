const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const { routeChromiumSearchRequest } = require("../browser-search/chromium-search-http-server.js");

test("chromium search HTTP contract exposes health and stable JSON", async () => {
  const health = await routeChromiumSearchRequest({
    url: "/health",
    searchService: { status: () => ({ availableEngines: ["bing", "brave"] }) },
    browserRuntime: { status: () => ({ browserConnected: true }) },
    startedAt: Date.now()
  });
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.body).runtime.browserConnected, true);
  assert.deepEqual(JSON.parse(health.body).search.availableEngines, ["bing", "brave"]);

  const stats = await routeChromiumSearchRequest({
    url: "/stats",
    searchService: { status: () => ({ availableEngines: ["bing"] }), stats: () => ({ engines: { bing: { requests: 2 } } }) },
    browserRuntime: { status: () => ({ activeContexts: 1, queuedRequests: 2 }) }
  });
  assert.equal(stats.status, 200);
  assert.equal(JSON.parse(stats.body).metrics.engines.bing.requests, 2);
  assert.equal(JSON.parse(stats.body).runtime.queuedRequests, 2);

  const autocomplete = await routeChromiumSearchRequest({
    url: "/autocomplete?q=open&language=en-US&providers=bing",
    searchService: {},
    autocompleteService: { suggest: async (input) => Result.ok({ query: input.query, suggestions: ["openai"] }) }
  });
  assert.equal(autocomplete.status, 200);
  assert.deepEqual(JSON.parse(autocomplete.body).suggestions, ["openai"]);

  let input;
  const response = await routeChromiumSearchRequest({
    url: "/search?q=Omen%20AI&format=json&language=en-US&categories=general,news&results=4&time_range=month&safesearch=1",
    searchService: {
      search: async (value) => {
        input = value;
        return Result.ok({ status: 200, payload: { query: value.query, results: [{ url: "https://example.com", title: "Example" }] } });
      }
    }
  });
  assert.equal(response.status, 200);
  assert.equal(input.query, "Omen AI");
  assert.equal(input.language, "en-US");
  assert.equal(input.categories, "general,news");
  assert.equal(input.limit, "4");
  assert.equal(input.timeRange, "month");
  assert.equal(input.safeSearch, "1");
  assert.equal(JSON.parse(response.body).results[0].title, "Example");
});

test("Chromium Search runtime config endpoint requires token or loopback", async () => {
  let applied;
  const runtimeSettings = { update: (value) => { applied = value; return value; } };
  const denied = await routeChromiumSearchRequest({
    method: "PUT",
    url: "/admin/config",
    searchService: {},
    runtimeSettings,
    adminToken: "secret",
    headers: {},
    remoteAddress: "10.0.0.2",
    body: { maxResults: 5 }
  });
  assert.equal(denied.status, 403);
  const allowed = await routeChromiumSearchRequest({
    method: "PUT",
    url: "/admin/config",
    searchService: {},
    runtimeSettings,
    adminToken: "secret",
    headers: { authorization: "Bearer secret" },
    remoteAddress: "10.0.0.2",
    body: { maxResults: 5 }
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual(applied, { maxResults: 5 });
});

test("Chromium Search OpenMetrics endpoint uses admin authorization", async () => {
  const input = {
    url: "/metrics",
    searchService: {
      stats: () => ({ engines: { bing: { requests: 2, successes: 1, failures: 1 } } }),
      status: () => ({ engines: { bing: { health: { status: "healthy" } } } })
    },
    browserRuntime: { status: () => ({ browserConnected: true, activeContexts: 1 }) },
    adminToken: "secret",
    remoteAddress: "10.0.0.2"
  };
  const denied = await routeChromiumSearchRequest(input);
  assert.equal(denied.status, 403);
  const allowed = await routeChromiumSearchRequest({ ...input, headers: { authorization: "Bearer secret" } });
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers["Content-Type"], /openmetrics-text/);
  assert.match(allowed.body, /chromium_search_engine_requests_total\{engine="bing"\} 2/);
  assert.match(allowed.body, /chromium_search_browser_connected 1/);
  const head = await routeChromiumSearchRequest({ ...input, method: "HEAD", headers: { authorization: "Bearer secret" } });
  assert.equal(head.body, "");
});

test("Chromium Search controlled probe endpoint requires admin authorization", async () => {
  const denied = await routeChromiumSearchRequest({
    method: "POST", url: "/admin/engines/bing/probe", searchService: {}, adminToken: "secret", remoteAddress: "10.0.0.2"
  });
  assert.equal(denied.status, 403);
  const allowed = await routeChromiumSearchRequest({
    method: "POST",
    url: "/admin/engines/bing/probe",
    searchService: { probeEngine: async (engine, body) => Result.ok({ engine, query: body.query }) },
    adminToken: "secret",
    headers: { authorization: "Bearer secret" },
    remoteAddress: "10.0.0.2",
    body: { query: "Acme" }
  });
  assert.equal(allowed.status, 200);
  assert.equal(JSON.parse(allowed.body).engine, "bing");
});

test("chromium search HTTP contract renders diagnostics and lightweight HTML", async () => {
  const failed = await routeChromiumSearchRequest({
    url: "/search?q=test",
    searchService: { search: async () => Result.fail("all search engines failed", { status: 502, failures: [["bing", "general", "blocked"]] }) }
  });
  assert.equal(failed.status, 502);
  assert.deepEqual(JSON.parse(failed.body).unresponsive_engines, [["bing", "general", "blocked"]]);

  const html = await routeChromiumSearchRequest({
    url: "/search?q=test&format=html",
    searchService: { search: async () => Result.ok({ status: 200, payload: { query: "<test>", results: [{ url: "https://example.com?a=1&b=2", title: "<Example>", content: "text" }] } }) }
  });
  assert.match(html.headers["Content-Type"], /text\/html/);
  assert.match(html.body, /&lt;Example&gt;/);
  assert.doesNotMatch(html.body, /<Example>/);
});
