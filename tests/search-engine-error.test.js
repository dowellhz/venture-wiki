"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  SEARCH_ENGINE_ERROR_CODES,
  classifySearchEngineError,
  createEmptySearchResultError,
  createSearchEngineHttpError
} = require("../browser-search/search-engine-error.js");

test("search engine errors classify upstream failures", () => {
  assert.equal(createSearchEngineHttpError("bing", 429).code, SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED);
  assert.equal(createSearchEngineHttpError("brave", 403).code, SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED);
  assert.equal(classifySearchEngineError(new Error("page timeout after 10s"), { engine: "bing" }).code, SEARCH_ENGINE_ERROR_CODES.TIMEOUT);
  assert.equal(classifySearchEngineError(new Error("CAPTCHA challenge page"), { engine: "startpage" }).code, SEARCH_ENGINE_ERROR_CODES.CAPTCHA);
});

test("empty search results do not affect engine health", () => {
  const error = createEmptySearchResultError("brave", "No results");
  assert.equal(error.code, SEARCH_ENGINE_ERROR_CODES.EMPTY_RESULT);
  assert.equal(error.retryable, false);
  assert.equal(error.affectsHealth, false);
});
