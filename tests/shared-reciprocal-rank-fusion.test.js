"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { fuseRankedLists } = require("../shared/reciprocal-rank-fusion.js");

test("shared RRF rejects duplicate keys inside one ranking and rewards cross-ranking consensus", () => {
  const results = fuseRankedLists([
    {
      method: "text",
      items: [
        { id: "text-only", score: 1000 },
        { id: "consensus", score: 2 },
        { id: "consensus", score: 1 }
      ]
    },
    {
      method: "vector",
      items: [
        { id: "vector-only", score: 0.99 },
        { id: "consensus", score: 0.8 }
      ]
    }
  ]);

  assert.equal(results[0].id, "consensus");
  assert.deepEqual(results[0].rrfRanks, { text: 2, vector: 2 });
  assert.equal(results[0].rrfMatchCount, 2);
});

test("shared RRF uses source priority only as a stable tie breaker", () => {
  const results = fuseRankedLists([
    { method: "first", items: [{ id: "web", sourceType: "web" }] },
    { method: "second", items: [{ id: "upload", sourceType: "uploaded" }] }
  ], {
    sourcePriority: ["uploaded", "web"]
  });

  assert.deepEqual(results.map((item) => item.id), ["upload", "web"]);
});
