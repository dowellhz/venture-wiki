"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPublicUrlPolicy } = require("../shared/public-url-policy.js");
const { createSafePublicHttpClient } = require("../crawler/safe-public-http-client.js");

test("safe public HTTP client validates every redirect before fetching it", async () => {
  const requests = [];
  const client = createSafePublicHttpClient({
    urlPolicy: createPublicUrlPolicy({
      resolveHostname: async () => ["93.184.216.34"]
    }),
    fetchImpl: async (url, init) => {
      requests.push({ url, redirect: init.redirect });
      return response(302, { location: "http://127.0.0.1/admin" });
    }
  });

  const result = await client.fetch("https://example.com/start");
  assert.equal(result.ok, false);
  assert.equal(result.securityBlocked, true);
  assert.equal(result.code, "PUBLIC_URL_PRIVATE_ADDRESS");
  assert.deepEqual(requests, [{
    url: "https://example.com/start",
    redirect: "manual"
  }]);
});

test("safe public HTTP client follows relative public redirects manually", async () => {
  const requests = [];
  const client = createSafePublicHttpClient({
    urlPolicy: createPublicUrlPolicy({
      resolveHostname: async () => ["93.184.216.34"]
    }),
    fetchImpl: async (url) => {
      requests.push(url);
      return requests.length === 1
        ? response(301, { location: "/final" })
        : response(200);
    }
  });

  const result = await client.fetch("https://example.com/start");
  assert.equal(result.ok, true);
  assert.equal(result.url, "https://example.com/final");
  assert.equal(result.redirectCount, 1);
  assert.deepEqual(requests, [
    "https://example.com/start",
    "https://example.com/final"
  ]);
});

test("safe public HTTP client stops redirect loops at the configured limit", async () => {
  let calls = 0;
  const client = createSafePublicHttpClient({
    maxRedirects: 1,
    urlPolicy: createPublicUrlPolicy({
      resolveHostname: async () => ["93.184.216.34"]
    }),
    fetchImpl: async () => {
      calls += 1;
      return response(302, { location: "/again" });
    }
  });

  const result = await client.fetch("https://example.com/start");
  assert.equal(result.ok, false);
  assert.equal(result.code, "PUBLIC_URL_TOO_MANY_REDIRECTS");
  assert.equal(calls, 2);
});

test("safe public HTTP client propagates request cancellation", async () => {
  const controller = new AbortController();
  const client = createSafePublicHttpClient({
    urlPolicy: createPublicUrlPolicy({
      resolveHostname: async () => ["93.184.216.34"]
    }),
    fetchImpl: async () => {
      controller.abort();
      const error = new Error("The operation was aborted");
      error.name = "AbortError";
      throw error;
    }
  });

  await assert.rejects(
    client.fetch("https://example.com/start", { signal: controller.signal }),
    (error) => error?.name === "AbortError"
  );
});

function response(status, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headers[String(name).toLowerCase()] || null
    },
    body: {
      cancel: async () => {}
    },
    text: async () => ""
  };
}
