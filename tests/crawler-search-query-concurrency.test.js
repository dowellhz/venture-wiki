"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  settleWithConcurrency
} = require("../crawler/crawler-search-provider-query-service.js");

test("configured crawler query scheduling bounds concurrency and preserves result order", async () => {
  let active = 0;
  let peak = 0;
  const results = await settleWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    if (value === 3) throw new Error("query failed");
    return value * 10;
  });

  assert.equal(peak, 2);
  assert.deepEqual(results.map((item) => item.status), [
    "fulfilled",
    "fulfilled",
    "rejected",
    "fulfilled",
    "fulfilled"
  ]);
  assert.equal(results[0].value, 10);
  assert.match(results[2].reason.message, /query failed/);
  assert.equal(results[4].value, 50);
});
