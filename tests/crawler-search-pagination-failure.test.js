"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerSearchProviderQueryService } = require("../crawler/crawler-search-provider-query-service.js");
const { createSearchProviderFailoverPolicy, partitionSearchChannelFailures } = require("../crawler/search-provider-failover-policy.js");

function service() {
  return createCrawlerSearchProviderQueryService({ searchResultLimit: 5,
    throwIfAborted: signal => signal?.throwIfAborted(),
    isAbortError: error => error.name === "AbortError", reportCrawlProgress: () => {} });
}

test("second page failure preserves first page and structured query identity through channel aggregation", async () => {
  const calls = [];
  const provider = { label: "test-search", supportsPaging: true,
    search: async (query, context) => {
      calls.push([query, context.pageNo]);
      if (context.pageNo === 2) throw Object.assign(new Error("HTTP 503"), { statusCode: 503, code: "ETIMEDOUT" });
      return { pages: [{ url: "https://example.com/company", title: "Company" }] };
    } };
  const outcome = await createSearchProviderFailoverPolicy().run({ channels: [{ key: "crawler", provider: provider.label,
    role: "primary", execute: () => service().fetchProvidersQueries([provider], [{ key: "funding", query: "funding news" }]) }] });
  assert.deepEqual(calls, [["funding news", 1], ["funding news", 2]]);
  assert.equal(outcome.pages.length, 1);
  const { providerFailures, providerWarnings } = partitionSearchChannelFailures(outcome, outcome.pages);
  assert.equal(providerWarnings.length, 0);
  assert.deepEqual(providerFailures, [{ channel: "crawler", provider: "test-search", code: "SEARCH_PROVIDER_PAGE_FAILED",
    message: "HTTP 503", statusCode: 503, pageNo: 2, query: "funding news", queryKey: "funding", causeCode: "ETIMEDOUT" }]);
  assert.equal(JSON.parse(JSON.stringify(outcome)).failures[0].pageNo, 2);
});

test("successful pagination remains complete; abort is propagated instead of becoming a partial result", async () => {
  const query = [{ key: "funding", query: "funding news" }];
  const provider = { label: "test-search", supportsPaging: true,
    search: async (_, { pageNo }) => ({ pages: [{ url: `https://example.com/${pageNo}` }] }) };
  const [success] = await service().fetchProvidersQueries([provider], query);
  assert.equal(success.status, "fulfilled");
  assert.equal(success.value.pages.length, 2);
  assert.deepEqual(success.value.failures, []);
  provider.search = async (_, { pageNo }) => {
    if (pageNo === 2) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    return { pages: [{ url: "https://example.com/1" }] };
  };
  await assert.rejects(createSearchProviderFailoverPolicy({ isAbortError: e => e.name === "AbortError" }).run({
    channels: [{ provider: provider.label, execute: () => service().fetchProvidersQueries([provider], query) }]
  }), { name: "AbortError" });
});
