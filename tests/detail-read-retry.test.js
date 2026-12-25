"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readDetailPart } = require("../shared/detail-read-retry.js");

test("detail retries are bounded and never retry query failures or cancellations", async () => {
  for (const [category, expected] of [["acquire_timeout", 2], ["query_cancelled_or_timeout", 1], ["query_error", 1], ["", 1]]) {
    const error = Object.assign(new Error("timeout"), { postgresFailure: category });
    let calls = 0;
    await assert.rejects(readDetailPart(async () => { calls++; throw error; }), error);
    assert.equal(calls, expected);
  }
});
