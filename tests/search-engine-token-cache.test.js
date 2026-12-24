"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createSearchEngineTokenCache } = require("../browser-search/search-engine-token-cache.js");

test("search token cache stores only explicitly allowed anonymous cookies", () => {
  let time = 1000;
  const cache = createSearchEngineTokenCache({
    now: () => time,
    policies: {
      bing: {
        allowedCookieNames: ["MUID", "session_token"],
        allowedDomains: ["bing.com"],
        ttlMs: 60000
      }
    }
  });

  const captured = cache.capture("bing", [
    { name: "MUID", value: "anonymous", domain: ".bing.com", path: "/", sameSite: "None", secure: true },
    { name: "session_token", value: "personal", domain: ".bing.com", path: "/" },
    { name: "MUID", value: "wrong-domain", domain: ".example.com", path: "/" },
    { name: "unlisted", value: "ignored", domain: ".bing.com", path: "/" }
  ]);

  assert.equal(captured.stored, 1);
  assert.deepEqual(cache.getContextOptions("bing").storageState.cookies.map((cookie) => cookie.name), ["MUID"]);
  assert.deepEqual(Object.keys(cache.status().engines), ["bing"]);

  time += 60001;
  assert.deepEqual(cache.getContextOptions("bing"), {});
  assert.equal(cache.status().size, 0);
});
