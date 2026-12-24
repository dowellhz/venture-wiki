"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");

test("compatibility exit requires complete zero-loss evidence from the catalog contract", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const result = catalog.evaluateCompatibilityExit("content-worker", completeEvidence());

  assert.equal(result.ok, true);
  assert.equal(result.rollbackOwner, "legacy-content-job-owner");
  assert.deepEqual(result.compatibilityEntrypoints, [
    "scripts/ingest-worker.mjs",
    "scripts/industry-document-worker.mjs",
    "scripts/entry-presentation-worker.mjs"
  ]);
});

test("compatibility exit fails closed for dual owner, loss, missing health or version drift", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const result = catalog.evaluateCompatibilityExit("content-worker", {
    ...completeEvidence(),
    activeOwners: ["content-worker", "legacy-content-job-owner"],
    duplicateEffects: 1,
    artifactLosses: 1,
    passedHealthChecks: ["postgres"],
    capabilityVersion: "2"
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /exactly one active target owner/);
  assert.match(result.failures.join("\n"), /zero duplicate effects/);
  assert.match(result.failures.join("\n"), /artifact losses/);
  assert.match(result.failures.join("\n"), /job-queue/);
  assert.match(result.failures.join("\n"), /capability version/);
});

test("owner cutover rollback rehearsal never enables both owners", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const target = catalog.validateActivation({
    activeUnits: ["content-worker"],
    configuredNames: ["DATABASE_URL", "INTERNAL_API_TOKEN"]
  });
  const rollback = catalog.validateActivation({
    activeUnits: [],
    activeOwners: ["legacy-content-job-owner"],
    configuredNames: ["DATABASE_URL", "INTERNAL_API_TOKEN"]
  });
  const unsafe = catalog.validateActivation({
    activeUnits: ["content-worker"],
    activeOwners: ["legacy-content-job-owner"],
    configuredNames: ["DATABASE_URL", "INTERNAL_API_TOKEN"]
  });

  assert.equal(target.ok, true);
  assert.equal(rollback.ok, true);
  assert.equal(unsafe.ok, false);
});

function completeEvidence() {
  return {
    activeOwners: ["content-worker"],
    observationWindow: "one-release-window",
    observationComplete: true,
    duplicateEffects: 0,
    terminalRegressions: 0,
    artifactLosses: 0,
    rollbackOwnerReady: true,
    passedHealthChecks: ["postgres", "job-queue"],
    contractVersion: "1",
    capabilityVersion: "1"
  };
}
