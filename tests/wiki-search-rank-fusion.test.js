"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildWikiSearchFusionKey,
  classifyTitleMatch,
  fuseWikiSearchRankings
} = require("../entry/wiki-search-rank-fusion.js");

test("wiki search RRF keeps exact title first and includes semantic-only results", () => {
  const results = fuseWikiSearchRankings([
    {
      method: "text",
      items: [{ entryId: "e1", title: "Acme", score: 11, method: "text", titleMatch: "exact" }]
    },
    {
      method: "us-text",
      items: [{ usCompanyId: "u1", title: "Acme Health", score: 11, method: "us-text", titleMatch: "partial" }]
    },
    {
      method: "vector",
      items: [
        { entryId: "e2", title: "Robotics Research", score: 0.99, method: "vector" },
        { entryId: "e1", title: "Acme", score: 0.8, method: "vector", titleMatch: "exact" }
      ]
    }
  ], { query: "Acme", limit: 5 });

  assert.deepEqual(results.map((item) => item.title), ["Acme", "Acme Health", "Robotics Research"]);
  assert.deepEqual(results[0].retrievalMethods, ["text", "vector"]);
  assert.equal(results[0].titleMatchBoost > 0, true);
  assert.equal(results[2].scoreKind, "rrf");
});

test("wiki search fusion keys keep US and local entries in separate namespaces", () => {
  assert.equal(buildWikiSearchFusionKey({ entryId: "same" }), "entry:same");
  assert.equal(buildWikiSearchFusionKey({ usCompanyId: "same" }), "us:same");
  assert.equal(classifyTitleMatch(" ACME  AI ", ["acme ai"]), "exact");
  assert.equal(classifyTitleMatch("Acme", ["Acme Health"]), "partial");
  assert.equal(classifyTitleMatch("Acme", ["Other"]), "none");
});
