"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createSearchProviderFailoverPolicy,
  isFailoverEligibleSearchError,
  normalizeSearchChannelOutcome,
  partitionSearchChannelFailures,
  searchFailureStatusCode
} = require("../crawler/search-provider-failover-policy.js");

test("only primary failures covered by usable fallback content become warnings", () => {
  const primary = { key: "primary", provider: "Primary", role: "primary", pages: [], failures: [new Error("HTTP 503")] };
  const fallback = { key: "fallback", provider: "Fallback", role: "fallback", pages: [{ url: "https://source.example/usable" }], failures: [] };
  const supplemental = { key: "extra", provider: "Extra", role: "supplemental", pages: [], failures: [new Error("HTTP 502")] };
  const run = { failover: { resolved: true }, outcomes: [primary, fallback, supplemental] };
  const result = partitionSearchChannelFailures(run, fallback.pages);
  assert.equal(result.providerWarnings.length, 1);
  assert.equal(result.providerWarnings[0].provider, "Primary");
  assert.deepEqual(result.providerWarnings[0].recoveredBy, ["Fallback"]);
  assert.equal(result.providerFailures.length, 1);
  assert.equal(result.providerFailures[0].provider, "Extra");
  for (const pages of [[], [{ url: "https://unrelated.example/page" }]]) {
    const uncovered = partitionSearchChannelFailures(run, pages);
    assert.equal(uncovered.providerWarnings.length, 0);
    assert.equal(uncovered.providerFailures.length, 2);
  }
  const partial = partitionSearchChannelFailures({ ...run, outcomes: [primary,
    { ...fallback, failures: [new Error("one fallback query failed")] }] }, fallback.pages);
  assert.equal(partial.providerWarnings.length, 0);
  assert.equal(partial.providerFailures.length, 2);
});

test("search provider failover resolves a primary HTTP 403 through a fallback channel", async () => {
  const events = [];
  const progress = [];
  const policy = createSearchProviderFailoverPolicy({
    audit: { record: async (type, detail) => events.push({ type, detail }) }
  });

  const result = await policy.run({
    subject: "Example AI",
    queries: [{ query: "Example AI funding" }],
    context: { reportProgress: (item) => progress.push(item) },
    channels: [
      {
        key: "chromium",
        provider: "Chromium Search",
        execute: async () => [{ status: "rejected", reason: new Error("Chromium Search HTTP 403") }]
      },
      {
        key: "deepseek",
        provider: "DeepSeek WebSearch",
        execute: async () => [{
          status: "fulfilled",
          value: { pages: [{ url: "https://example.com/funding" }] }
        }]
      }
    ]
  });

  assert.equal(result.failover.attempted, true);
  assert.equal(result.failover.resolved, true);
  assert.deepEqual(result.attemptedProviders, ["Chromium Search", "DeepSeek WebSearch"]);
  assert.deepEqual(result.resultProviders, ["DeepSeek WebSearch"]);
  assert.deepEqual(result.pages.map((page) => page.url), ["https://example.com/funding"]);
  assert.equal(events[0].type, "crawler.search_provider_failover.success");
  assert.equal(events[0].detail.triggers[0].statusCode, 403);
  assert.match(progress[0].message, /备用搜索渠道已接管/);
});

test("search provider failover records exhaustion when every configured channel fails", async () => {
  const events = [];
  const policy = createSearchProviderFailoverPolicy({
    audit: { record: async (type, detail) => events.push({ type, detail }) }
  });

  const result = await policy.run({
    subject: "Example AI",
    channels: [
      {
        provider: "BingDirect",
        execute: async () => ({ pages: [], failures: ["funding@bing.com: HTTP 503"] })
      },
      {
        provider: "DeepSeek WebSearch",
        execute: async () => [{ status: "rejected", reason: new Error("DeepSeek WebSearch HTTP 429") }]
      }
    ]
  });

  assert.equal(result.failover.attempted, true);
  assert.equal(result.failover.resolved, false);
  assert.equal(events[0].type, "crawler.search_provider_failover.exhausted");
  assert.equal(events[0].detail.fallbackPages, 0);
});

test("search provider failover does not start WebSearch when Chromium has usable pages", async () => {
  const timeout = new Error("Chromium Search timed out after 12000ms");
  timeout.name = "SearchProviderTimeoutError";
  timeout.code = "SEARCH_PROVIDER_TIMEOUT";
  let fallbackCalls = 0;
  const policy = createSearchProviderFailoverPolicy({
    isAbortError: (error) => error?.name === "AbortError"
  });

  const result = await policy.run({
    subject: "张牧涵",
    queries: [{ query: "张牧涵" }],
    channels: [
      {
        key: "chromium",
        provider: "Chromium Search",
        execute: async () => [
          {
            status: "fulfilled",
            value: { pages: [{ url: "https://www.ai.pku.edu.cn/info/1009/1772.htm" }] }
          },
          { status: "rejected", reason: timeout }
        ]
      },
      {
        key: "deepseek",
        provider: "DeepSeek WebSearch",
        execute: async () => {
          fallbackCalls += 1;
          return [{
            status: "fulfilled",
            value: { pages: [{ url: "https://muhanzhang.github.io/" }] }
          }];
        }
      }
    ]
  });

  assert.deepEqual(result.pages.map((page) => page.url), ["https://www.ai.pku.edu.cn/info/1009/1772.htm"]);
  assert.equal(result.failover.attempted, false);
  assert.equal(result.failover.resolved, false);
  assert.deepEqual(result.attemptedProviders, ["Chromium Search"]);
  assert.deepEqual(result.resultProviders, ["Chromium Search"]);
  assert.equal(fallbackCalls, 0);
});

test("search provider failover starts WebSearch when Chromium returns no usable pages", async () => {
  let fallbackCalls = 0;
  const policy = createSearchProviderFailoverPolicy();

  const result = await policy.run({
    subject: "Example AI",
    channels: [
      {
        key: "chromium",
        provider: "Chromium Search",
        execute: async () => []
      },
      {
        key: "deepseek",
        provider: "DeepSeek WebSearch",
        execute: async () => {
          fallbackCalls += 1;
          return [{ url: "https://example.com/funding" }];
        }
      }
    ]
  });

  assert.deepEqual(result.pages.map((page) => page.url), ["https://example.com/funding"]);
  assert.equal(result.failover.attempted, true);
  assert.equal(result.failover.resolved, true);
  assert.equal(fallbackCalls, 1);
});

test("search provider failover helpers classify only retryable provider failures", () => {
  assert.equal(isFailoverEligibleSearchError(new Error("Bocha HTTP 403")), true);
  assert.equal(isFailoverEligibleSearchError(new Error("DeepSeek WebSearch HTTP 429")), true);
  assert.equal(isFailoverEligibleSearchError(new Error("Chromium Search HTTP 502")), true);
  assert.equal(isFailoverEligibleSearchError(new Error("socket timed out")), true);
  assert.equal(isFailoverEligibleSearchError(new Error("Bocha HTTP 401")), false);
  assert.equal(searchFailureStatusCode({ statusCode: 503 }), 503);
  assert.deepEqual(normalizeSearchChannelOutcome({
    pages: [{ url: "https://example.com" }],
    failures: ["BingDirect HTTP 403"]
  }), {
    pages: [{ url: "https://example.com" }],
    failures: ["BingDirect HTTP 403"]
  });
});
