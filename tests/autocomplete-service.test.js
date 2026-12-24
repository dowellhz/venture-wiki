"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const { createAutocompleteService } = require("../browser-search/autocomplete-service.js");
const { createSearchResultCache } = require("../browser-search/search-result-cache.js");

test("autocomplete service aggregates, deduplicates and caches provider suggestions", async () => {
  let calls = 0;
  const provider = (name, suggestions) => ({ name, suggest: async () => { calls += 1; return Result.ok({ suggestions }); } });
  const service = createAutocompleteService({
    providers: [provider("bing", ["OpenAI", "openai funding"]), provider("brave", ["openai", "OpenAI news"])],
    cache: createSearchResultCache({ ttlMs: 1000 })
  });
  const first = await service.suggest({ query: "open" });
  const second = await service.suggest({ query: "open" });
  assert.deepEqual(first.suggestions, ["OpenAI", "openai funding", "OpenAI news"]);
  assert.deepEqual(second.suggestions, first.suggestions);
  assert.equal(calls, 2);
});

test("autocomplete service isolates provider failures and ignores short queries", async () => {
  const service = createAutocompleteService({ providers: [
    { name: "bing", suggest: async () => Result.ok({ suggestions: ["answer"] }) },
    { name: "brave", suggest: async () => Result.fail("timeout") }
  ], minQueryLength: 2 });
  assert.deepEqual((await service.suggest({ query: "o" })).suggestions, []);
  const result = await service.suggest({ query: "open" });
  assert.deepEqual(result.suggestions, ["answer"]);
  assert.deepEqual(result.unresponsive_providers, [["brave", "timeout"]]);
});
