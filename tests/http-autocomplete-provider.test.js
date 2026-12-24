"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { HttpAutocompleteProvider, createDefaultAutocompleteProviders } = require("../browser-search/http-autocomplete-provider.js");

test("default autocomplete providers build Bing, Brave and Startpage requests", async () => {
  const calls = [];
  const payloads = {
    bing: { s: [{ q: "\uE000openai\uE001 funding" }] },
    brave: ["open", ["openai funding"]],
    startpage: ["open", ["openai company"]]
  };
  const fetchImpl = async (url, options) => {
    const name = new URL(url).hostname === "www.bing.com" ? "bing" : new URL(url).hostname === "search.brave.com" ? "brave" : "startpage";
    calls.push({ name, url, options });
    return { ok: true, json: async () => payloads[name] };
  };
  const providers = createDefaultAutocompleteProviders({ fetchImpl });
  const results = await Promise.all(providers.map((provider) => provider.suggest({ query: "open", language: "en-US" })));
  assert.deepEqual(results.map((result) => result.suggestions[0]), ["openai funding", "openai funding", "openai company"]);
  assert.match(calls[0].url, /AS\/Suggestions/);
  assert.equal(calls[1].options.headers.Cookie, "country=all");
  assert.match(calls[2].options.headers["User-Agent"], /Chrome/);
});

test("autocomplete provider converts upstream and timeout failures to Result", async () => {
  const provider = new HttpAutocompleteProvider({
    name: "test",
    buildRequest: () => ({ url: "https://example.test" }),
    parseResponse: () => [],
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) })
  });
  const result = await provider.suggest({ query: "test" });
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
});
