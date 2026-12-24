const assert = require("node:assert/strict");
const test = require("node:test");

const { createChromiumSearchAdminClient } = require("../browser-search/chromium-search-admin-client.js");

test("Chromium Search admin client tests search and pushes runtime settings", async () => {
  const calls = [];
  const client = createChromiumSearchAdminClient({
    getConfig: () => ({
      baseUrl: "http://search.test:8090",
      bingBaseUrl: "https://www.bing.com",
      braveBaseUrl: "https://search.brave.com",
      startpageBaseUrl: "https://www.startpage.com",
      defaultEngines: "bing,brave",
      defaultLanguage: "en-US",
      defaultCategories: "general,news",
      timeoutMs: 12000,
      maxAttempts: 2,
      maxResults: 8,
      adminToken: "secret"
    }),
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      if (String(url).includes("/search")) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ query: "Acme", number_of_results: 1, results: [{ title: "Acme", url: "https://acme.test", engines: ["bing", "brave"] }] }) };
      }
      if (String(url).includes("/admin/config")) return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, settings: JSON.parse(options.body) }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    }
  });

  const tested = await client.testSearch("Acme");
  assert.equal(tested.ok, true);
  assert.equal(tested.resultCount, 1);
  assert.deepEqual(tested.engines, ["bing", "brave"]);
  assert.match(calls[0].url, /language=en-US/);
  const refreshed = await client.refreshSettings();
  assert.equal(refreshed.ok, true);
  assert.equal(calls[1].options.headers.Authorization, "Bearer secret");
  assert.equal(JSON.parse(calls[1].options.body).maxResults, 8);
  assert.equal(JSON.parse(calls[1].options.body).defaultEngines, "bing,brave");
  assert.equal(JSON.parse(calls[1].options.body).startpageBaseUrl, "https://www.startpage.com");
  await client.getStats();
  await client.probeEngine("bing", "Acme");
  assert.match(calls[2].url, /\/stats$/);
  assert.match(calls[3].url, /\/admin\/engines\/bing\/probe$/);
  assert.equal(calls[3].options.headers.Authorization, "Bearer secret");
});
