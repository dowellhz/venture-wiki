"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFallbackBrowserRuntime
} = require("../browser-search/fallback-browser-runtime.js");
const {
  SEARCH_ENGINE_ERROR_CODES,
  SearchEngineError
} = require("../browser-search/search-engine-error.js");

test("fallback browser runtime keeps successful work on the primary browser", async () => {
  let fallbackCalls = 0;
  const runtime = createFallbackBrowserRuntime({
    primary: { withPage: (run) => run({ provider: "lightpanda" }), status: () => ({ browserConnected: true, activeContexts: 1 }) },
    fallback: { withPage: () => { fallbackCalls += 1; }, status: () => ({ browserConnected: false, queuedRequests: 2 }) }
  });

  assert.equal(await runtime.withPage((page) => page.provider), "lightpanda");
  assert.equal(fallbackCalls, 0);
  assert.equal(runtime.status().fallbackCount, 0);
  assert.equal(runtime.status().browserConnected, true);
  assert.equal(runtime.status().activeContexts, 1);
  assert.equal(runtime.status().queuedRequests, 2);
});

test("fallback browser runtime retries compatibility failures on Chromium", async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const runtime = createFallbackBrowserRuntime({
    primary: {
      withPage: async () => {
        primaryCalls += 1;
        throw new Error("CDP method is not implemented");
      }
    },
    fallback: {
      withPage: (run) => {
        fallbackCalls += 1;
        return run({ provider: "chromium" });
      }
    }
  });

  assert.equal(await runtime.withPage((page) => page.provider), "chromium");
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 1);
  assert.equal(runtime.status().fallbackCount, 1);
  assert.match(runtime.status().lastFallbackReason, /CDP method/);
});

for (const code of [
  SEARCH_ENGINE_ERROR_CODES.CAPTCHA,
  SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED,
  SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED,
  SEARCH_ENGINE_ERROR_CODES.SUSPENDED,
  SEARCH_ENGINE_ERROR_CODES.QUEUE_FULL
]) {
  test(`fallback browser runtime does not repeat upstream ${code} failures`, async () => {
    let fallbackCalls = 0;
    const failure = new SearchEngineError(code, code, { retryable: false });
    const runtime = createFallbackBrowserRuntime({
      primary: { withPage: async () => { throw failure; } },
      fallback: { withPage: async () => { fallbackCalls += 1; } }
    });

    await assert.rejects(() => runtime.withPage(async () => "unused"), (error) => error === failure);
    assert.equal(fallbackCalls, 0);
  });
}

test("fallback browser runtime closes both providers", async () => {
  const closed = [];
  const runtime = createFallbackBrowserRuntime({
    primary: { withPage: async () => {}, close: async () => closed.push("primary") },
    fallback: { withPage: async () => {}, close: async () => closed.push("fallback") }
  });
  await runtime.close();
  assert.deepEqual(closed.sort(), ["fallback", "primary"]);
});
