"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isFixtureInvocation } = require("../scripts/verification/reranker-process-recovery.cjs");
test("reranker process verifier accepts only its explicit fixture mode", () => {
  assert.equal(isFixtureInvocation(["--model", "reranker-process-fixture", "--serve"]), true);
  for (const args of [[], ["--serve"], ["--model", "production", "--serve"], ["--model", "reranker-process-fixture", "--serve", "extra"]]) {
    assert.equal(isFixtureInvocation(args), false);
  }
});
