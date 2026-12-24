"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createInternalResearchSearchRoutes
} = require("../routes/internal-research-search-routes.js");

test("internal research route prefers the regional Research module port", async () => {
  const calls = [];
  let response = null;
  const routes = createInternalResearchSearchRoutes({
    json: async (_res, payload, status) => { response = { payload, status }; },
    readBodyJson: async () => ({ subject: "目标企业", queries: ["融资进展"] }),
    crawlerService: {
      fetchConfiguredSearchInfo: async () => {
        throw new Error("concrete crawler must not be called");
      }
    },
    searchResearch: async (message) => {
      calls.push(message);
      return {
        pages: [{ url: "https://example.com", title: "来源", rawText: "有效正文" }],
        urls: ["https://example.com"],
        providers: ["cn-chromium"]
      };
    },
    internalApiToken: "test-token",
    internalResearchSearchProxyUrl: ""
  });

  const handled = await routes.handle(
    { method: "POST", headers: { "x-internal-worker-token": "test-token" } },
    {},
    new URL("http://localhost/api/internal/research-search")
  );

  assert.equal(handled, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].subject, "目标企业");
  assert.equal(calls[0].queries[0].query, "融资进展");
  assert.deepEqual(response.payload.providers, ["cn-chromium"]);
});
