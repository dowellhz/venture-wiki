"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkFactReviewRequestSize, MAX_FACT_REVIEW_REQUEST_BYTES } = require("../quality/wiki-lint-fact-review-contract.js");
test("fact review input limit counts encoded bytes and rejects oversize instead of clipping", () => {
  assert.equal(checkFactReviewRequestSize([{ content: "CEO A" }]).ok, true);
  const result = checkFactReviewRequestSize([{ content: "中".repeat(MAX_FACT_REVIEW_REQUEST_BYTES / 2) }]);
  assert.equal(result.code, "FACT_AUDIT_INPUT_TOO_LARGE");
  assert.ok(result.bytes > MAX_FACT_REVIEW_REQUEST_BYTES);
});
