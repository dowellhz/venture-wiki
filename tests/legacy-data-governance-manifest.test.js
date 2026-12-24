const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const {
  EXIT_GATE_CODES,
  LEGACY_DATA_DOMAIN_ORDER,
  assertValidLegacyDataGovernanceManifest,
  getLegacyDataGovernanceDomain,
  listLegacyDataGovernanceDomains
} = require("../shared/legacy-data-governance-manifest.js");

test("legacy data governance manifest registers all audit domains", async () => {
  const { LEGACY_DATA_DOMAIN_ORDER: auditDomainOrder } = await import("../scripts/audit-legacy-data.mjs");

  assert.deepEqual(LEGACY_DATA_DOMAIN_ORDER, auditDomainOrder);
  assert.equal(listLegacyDataGovernanceDomains().length, auditDomainOrder.length);
});

test("legacy data governance manifest has required exit gates and test references", () => {
  const validation = assertValidLegacyDataGovernanceManifest();

  assert.equal(validation.ok, true, validation.errors.join("\n"));
  for (const domain of LEGACY_DATA_DOMAIN_ORDER) {
    const config = getLegacyDataGovernanceDomain(domain);
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.NO_BLOCKING_DEBT));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.NO_REPAIRABLE_DEBT));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.NO_DRY_RUN_CHANGES));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.RUNTIME_FALLBACK_REMOVED));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.CANONICAL_WRITE_TESTS_PRESENT));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.OBSERVATION_WINDOW_SATISFIED));
    assert.ok(config.exitGates.includes(EXIT_GATE_CODES.BACKFILL_APPLY_DISABLED_AFTER_RETIRE));
    for (const testFile of config.canonicalWriteTests) assert.equal(fs.existsSync(testFile), true, `${domain}: ${testFile}`);
  }
});

test("legacy data governance manifest separates deterministic and semantic debt", () => {
  const companyProfile = getLegacyDataGovernanceDomain("company-profile");
  const personDerived = getLegacyDataGovernanceDomain("person-derived");

  assert.equal(companyProfile.deterministicDebtOnly, true);
  assert.equal(companyProfile.semanticDebtBlocksExit, false);
  assert.ok(companyProfile.forbiddenSemanticFields.includes("companyIntroData.financingHistory"));
  assert.ok(personDerived.forbiddenSemanticFields.includes("personFacts"));
});

test("legacy data governance manifest reports every malformed contract field", () => {
  assert.equal(getLegacyDataGovernanceDomain("missing"), null);
  const validation = assertValidLegacyDataGovernanceManifest({
    broken: {
      domain: "wrong", lifecycleStatus: "unknown", auditRuleCodes: [], allowedBackfillFields: null,
      forbiddenSemanticFields: null, runtimeFallbackRemoved: "yes", canonicalWriteTests: [], exitGates: []
    }
  });
  assert.equal(validation.ok, false);
  assert.equal(validation.errors.length, 8);
  assert.equal(validation.errors.some((error) => error.includes("domain field")), true);
  assert.equal(validation.errors.some((error) => error.includes("lifecycleStatus")), true);
});
