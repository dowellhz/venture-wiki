const assert = require("node:assert/strict");
const test = require("node:test");

test("data consistency risk check parses files and reports matching controls", async () => {
  const {
    parseArgs,
    runDataConsistencyRiskCheck
  } = await import("../scripts/data-consistency-risk-check.mjs");

  const options = parseArgs([
    "--file", "quality/data-accuracy-audit-service.js",
    "scripts/legacy-data-governance-observe.mjs",
    "--fail-on-risk"
  ], {});
  const result = runDataConsistencyRiskCheck(options);

  assert.equal(options.failOnRisk, true);
  assert.equal(result.ok, false);
  assert.equal(result.requiresReview, true);
  assert.deepEqual(result.risks.map((risk) => risk.id), [
    "us-company-evidence-extraction",
    "legacy-backfill-governance",
    "production-audit-loop"
  ]);
  assert.ok(result.risks[0].requiredTests.includes("tests/data-accuracy-audit-service.test.js"));
});

test("data consistency risk check passes when no high-risk paths match", async () => {
  const { runDataConsistencyRiskCheck } = await import("../scripts/data-consistency-risk-check.mjs");

  const result = runDataConsistencyRiskCheck({
    files: ["frontend/app.js"],
    failOnRisk: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.requiresReview, false);
});
