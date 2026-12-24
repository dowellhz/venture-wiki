"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchResultPipeline } = require("../browser-search/result-pipeline/search-result-pipeline.js");

test("search result pipeline normalizes URLs and merges engine provenance", () => {
  const pipeline = createSearchResultPipeline();
  const results = pipeline.process([
    [
      { url: "https://example.com/report?utm_source=bing#top", title: "Report", content: "short", engine: "bing", engines: ["bing"] },
      { url: "https://bing-only.test/a", title: "Bing", engine: "bing", engines: ["bing"] }
    ],
    [
      { url: "https://example.com/report?fbclid=x", title: "Report", content: "longer evidence", engine: "brave", engines: ["brave"] }
    ]
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].url, "https://example.com/report");
  assert.equal(results[0].content, "longer evidence");
  assert.deepEqual(results[0].engines, ["bing", "brave"]);
  assert.deepEqual(results[0].positions, { bing: 1, brave: 1 });
});

test("RRF ranks engine consensus and enforces host diversity", () => {
  const pipeline = createSearchResultPipeline({ rankingMode: "rrf", engineWeights: { brave: 2 }, maxResultsPerHost: 1 });
  const results = pipeline.process([
    [
      { url: "https://one.test/a", title: "A", engine: "bing", engines: ["bing"] },
      { url: "https://one.test/b", title: "B", engine: "bing", engines: ["bing"] }
    ],
    [
      { url: "https://two.test/c", title: "C", engine: "brave", engines: ["brave"] },
      { url: "https://one.test/a", title: "A", engine: "brave", engines: ["brave"] }
    ]
  ]);
  assert.equal(results[0].title, "A");
  assert.ok(results[0].rankingSignals.includes("multi_engine_consensus"));
  assert.equal(results.filter((result) => result.hostname === "one.test").length, 1);
});

test("result host policy blocks and reprioritizes configured sources", () => {
  const pipeline = createSearchResultPipeline({
    rankingMode: "rrf",
    hostPolicy: {
      blockedHosts: ["spam.test"],
      highPriorityHosts: ["official.test"],
      lowPriorityHosts: ["weak.test"]
    }
  });
  const results = pipeline.process([[
    { url: "https://weak.test/a", title: "Weak", engine: "bing" },
    { url: "https://official.test/a", title: "Official", engine: "bing" },
    { url: "https://spam.test/a", title: "Spam", engine: "bing" }
  ]]);
  assert.deepEqual(results.map((result) => result.title), ["Official", "Weak"]);
  assert.ok(results[0].rankingSignals.includes("high_priority_host"));
});

test("result pipeline preserves typed paper metadata when merging a web duplicate", () => {
  const pipeline = createSearchResultPipeline();
  const results = pipeline.process([
    [{ url: "https://example.test/paper", engine: "bing", type: "web", metadata: { source: "bing" } }],
    [{ url: "https://example.test/paper", engine: "brave", type: "paper", doi: "10.1234/test", thumbnail: "https://example.test/thumb.jpg", metadata: { publisher: "Example" } }]
  ]);
  assert.equal(results[0].type, "paper");
  assert.equal(results[0].doi, "10.1234/test");
  assert.equal(results[0].thumbnail, "https://example.test/thumb.jpg");
  assert.deepEqual(results[0].metadata, { publisher: "Example", source: "bing" });
});
