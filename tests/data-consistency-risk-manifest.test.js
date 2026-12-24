const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const {
  DATA_CONSISTENCY_RISK_CONTROLS,
  getDataConsistencyRiskArea,
  listDataConsistencyRiskAreas,
  matchDataConsistencyRiskAreas,
  validateDataConsistencyRiskManifest
} = require("../shared/data-consistency-risk-manifest.js");

test("data consistency risk manifest validates required controls and test files", () => {
  const validation = validateDataConsistencyRiskManifest();

  assert.equal(validation.ok, true, validation.errors.join("\n"));
  for (const area of listDataConsistencyRiskAreas()) {
    assert.ok(area.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS), `${area.id}: focused tests required`);
    for (const testFile of area.requiredTests) assert.equal(fs.existsSync(testFile), true, `${area.id}: ${testFile}`);
  }
});

test("data consistency risk manifest marks requested high-risk business flows", () => {
  const usEvidence = getDataConsistencyRiskArea("us-company-evidence-extraction");
  const legacy = getDataConsistencyRiskArea("legacy-backfill-governance");
  const sourceLink = getDataConsistencyRiskArea("source-link-bidirectional-consistency");
  const productionAudit = getDataConsistencyRiskArea("production-audit-loop");

  assert.ok(usEvidence.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.NO_SEMANTIC_BACKFILL));
  assert.ok(legacy.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.DRY_RUN_BACKFILL));
  assert.ok(sourceLink.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.BIDIRECTIONAL_LINK_CHECK));
  assert.ok(productionAudit.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.PRODUCTION_OBSERVATION));
});

test("data consistency risk manifest matches changed files to risk areas", () => {
  const matches = matchDataConsistencyRiskAreas([
    "shared-company/company-evidence-service.js",
    "scripts/backfill-legacy-data.mjs",
    "entry/source-link-legacy-normalizer.js",
    "frontend/app.js"
  ]);

  assert.deepEqual(matches.map((item) => item.area.id), [
    "us-company-evidence-extraction",
    "legacy-backfill-governance",
    "source-link-bidirectional-consistency"
  ]);
});

test("radar risk review includes recovery, budget and publication persistence boundaries", () => {
  const files = [
    "radar-company/financing-job-recovery-service.js",
    "storage/postgres/radar/postgres-radar-model-budget-store.js",
    "storage/postgres/postgres-entry-commit-store.js",
    "entry/entry-publication-subscriber-delivery.js",
    "ai/model-call-budget-service.js",
    "storage/local/radar-readonly-state-write-guard.js"
  ];
  const [match] = matchDataConsistencyRiskAreas(files);
  assert.equal(match.area.id, "financing-radar-lifecycle");
  assert.deepEqual(match.matchedFiles, files);
  assert.ok(match.area.requiredControls.includes(DATA_CONSISTENCY_RISK_CONTROLS.PRODUCTION_OBSERVATION));
});
