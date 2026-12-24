"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("Chromium search engine smoke checks every engine independently", async () => {
  const {
    DEFAULT_CHROMIUM_SEARCH_SMOKE_QUERY,
    runChromiumSearchEngineSmoke
  } = await import("../scripts/chromium-search-engine-smoke.mjs");
  const requested = [];
  const queries = [];
  const result = await runChromiumSearchEngineSmoke({
    baseUrl: "http://search.local",
    engines: ["bing", "brave", "startpage"],
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams.get("engines"));
      queries.push(new URL(url).searchParams.get("q"));
      return {
        ok: true,
        status: 200,
        json: async () => ({ results: [{ title: "result", url: "https://example.com" }] })
      };
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(requested, ["bing", "brave", "startpage"]);
  assert.deepEqual(queries, Array(3).fill(DEFAULT_CHROMIUM_SEARCH_SMOKE_QUERY));
  assert.deepEqual(result.samples.map((sample) => sample.resultCount), [1, 1, 1]);
  assert.deepEqual(result.samples.map((sample) => sample.failureKind), ["", "", ""]);
});

test("Chromium search engine smoke reports structured upstream failures", async () => {
  const { runChromiumSearchEngineSmoke } = await import("../scripts/chromium-search-engine-smoke.mjs");
  const result = await runChromiumSearchEngineSmoke({
    engines: ["brave"],
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: "search unavailable", unresponsive_engines: [{ engine: "brave", code: "timeout" }] })
    })
  });

  assert.equal(result.ok, false);
  assert.equal(result.samples[0].status, 503);
  assert.equal(result.samples[0].requestOk, false);
  assert.equal(result.samples[0].engineExecutionOk, false);
  assert.equal(result.samples[0].usefulResultsOk, false);
  assert.equal(result.samples[0].failureKind, "http_error");
  assert.equal(result.samples[0].failures[0].code, "timeout");
});

test("Chromium search engine smoke distinguishes a healthy empty response from an upstream failure", async () => {
  const { runChromiumSearchEngineSmoke } = await import("../scripts/chromium-search-engine-smoke.mjs");
  const result = await runChromiumSearchEngineSmoke({
    engines: ["bing"],
    requiredEngines: ["bing"],
    gate: "required",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [], failures: [] })
    })
  });

  assert.equal(result.ok, false);
  assert.equal(result.samples[0].requestOk, true);
  assert.equal(result.samples[0].engineExecutionOk, true);
  assert.equal(result.samples[0].usefulResultsOk, false);
  assert.equal(result.samples[0].failureKind, "no_usable_results");
  assert.match(result.samples[0].error, /no usable external results/);
  assert.equal(result.assessment.failedRequired[0].failureKind, "no_usable_results");
});

test("required gate passes with Bing while preserving optional engine failures", async () => {
  const { runChromiumSearchEngineSmoke } = await import("../scripts/chromium-search-engine-smoke.mjs");
  const result = await runChromiumSearchEngineSmoke({
    engines: ["bing", "brave", "startpage"],
    requiredEngines: ["bing"],
    gate: "required",
    fetchImpl: async (url) => {
      const engine = new URL(url).searchParams.get("engines");
      if (engine === "bing") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ results: [{ title: "result", url: "https://example.com" }] })
        };
      }
      return {
        ok: false,
        status: 502,
        json: async () => ({
          error: "all search engines failed",
          failures: [[engine, "general", engine === "brave" ? "rate limited" : "captcha"]]
        })
      };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.assessment.requiredOk, true);
  assert.equal(result.assessment.diversityOk, false);
  assert.deepEqual(result.assessment.healthyRequired, ["bing"]);
  assert.deepEqual(result.assessment.failedOptional.map((item) => item.engine), ["brave", "startpage"]);
});

test("required gate fails when no required engine is healthy", async () => {
  const { runChromiumSearchEngineSmoke } = await import("../scripts/chromium-search-engine-smoke.mjs");
  const result = await runChromiumSearchEngineSmoke({
    engines: ["bing", "brave"],
    requiredEngines: ["bing"],
    gate: "required",
    fetchImpl: async (url) => {
      const engine = new URL(url).searchParams.get("engines");
      return {
        ok: engine === "brave",
        status: engine === "brave" ? 200 : 502,
        json: async () => engine === "brave"
          ? { results: [{ title: "result", url: "https://example.com" }] }
          : { error: "bing unavailable", failures: [["bing", "general", "timeout"]] }
      };
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.assessment.requiredOk, false);
  assert.equal(result.assessment.diversityOk, false);
  assert.deepEqual(result.assessment.failedRequired.map((item) => item.engine), ["bing"]);
});
