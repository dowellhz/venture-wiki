"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  markUnverifiedCompanyFallback
} = require("../company/ai/company-analysis-fallback-policy.js");

test("company analysis fallback is retained as retryable incomplete output", () => {
  const result = markUnverifiedCompanyFallback({
    type: "公司",
    sections: { CEO: "规则推断值" },
    generationState: { timeoutFailures: 1 }
  }, "model_request_failed");

  assert.equal(result.generationState.status, "incomplete");
  assert.equal(result.generationState.semanticFallback, true);
  assert.equal(result.generationState.retryable, true);
  assert.equal(result.generationState.reason, "model_request_failed");
  assert.equal(result.generationState.timeoutFailures, 1);
  assert.equal(result.sections.CEO, "规则推断值");
});

test("non-company deterministic fallback keeps its existing publication state", () => {
  const result = { type: "行业", generationState: { status: "complete" } };
  assert.equal(markUnverifiedCompanyFallback(result), result);
});
