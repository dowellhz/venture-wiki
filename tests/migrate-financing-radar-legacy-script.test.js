"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs, runMigration } = require("../scripts/migrate-financing-radar-legacy.js");
const fingerprint = "a".repeat(64);
const commit = "b".repeat(40);
const execute = parseArgs(["--execute", "--expected-fingerprint", fingerprint, "--expected-commit", commit]);

test("radar migration CLI defaults to inspection and rejects ambiguous or incomplete execution arguments", () => {
  assert.equal(parseArgs([]).execute, false);
  assert.equal(parseArgs(["--dry-run", "--include-records"]).includeRecords, true);
  for (const args of [["--execute"], ["--expected-fingerprint", "short"], ["--unknown"],
    ["--dry-run", "--execute"], ["--dry-run", "--dry-run"], ["--expected-commit"]]) {
    assert.throws(() => parseArgs(args));
  }
  assert.equal(execute.expectedFingerprint, fingerprint);
  assert.equal(execute.expectedCommit, commit);
});

test("inspection exposes all-source counts and migration fingerprint without importing or printing raw content", async () => {
  const report = {
    candidates: 0, snapshot: { financingRadar: { candidates: [{ id: "hidden", sourceText: "private material" }] } },
    inspection: { version: 1, fingerprint, requiresReconciliation: true,
      conflicts: [{ code: "divergent-collections" }], collections: { candidates: [{ key: "hidden" }], runs: [] } },
    migration: { fingerprint: "old" }
  };
  const store = { isEnabled: () => true, inspectFinancingRadarLegacyState: async () => report,
    migrateFinancingRadarLegacyState: () => assert.fail("must not migrate") };
  const summary = await runMigration({ store, options: parseArgs([]), verifyWriteTarget: () => assert.fail("no write guard during inspection") });
  assert.equal(summary.dryRun, true);
  assert.equal(summary.uniqueCandidates, 1);
  assert.equal(summary.inspection.requiresReconciliation, true);
  assert.equal(summary.migration.fingerprint, "old");
  assert.equal(summary.snapshot, undefined);
  assert.equal(summary.collections, undefined);
  const details = await runMigration({ store, options: parseArgs(["--include-records"]) });
  assert.deepEqual(details.snapshot, report.snapshot);
  assert.deepEqual(details.collections, report.inspection.collections);
});

test("write target rejection happens before database access", async () => {
  const result = await runMigration({ store: { isEnabled: () => assert.fail("guard first") }, options: execute,
    rootDir: "/deployment", verifyWriteTarget: args => {
      assert.deepEqual(args, { rootDir: "/deployment", expectedCommit: commit });
      return { ok: false, error: "wrong deployment" };
    } });
  assert.equal(result.ok, false);
  assert.equal(result.error, "wrong deployment");
});

test("execution forwards the supplied fingerprint without replacing it from a fresh snapshot", async () => {
  const manifest = { fingerprint, candidateKeys: ["deleted"] };
  const result = await runMigration({ options: execute, verifyWriteTarget: () => ({ ok: true }), store: {
    isEnabled: () => true,
    inspectFinancingRadarLegacyState: () => assert.fail("do not replace expected snapshot"),
    migrateFinancingRadarLegacyState: async args => {
      assert.deepEqual(args, { expectedFingerprint: fingerprint });
      return { ok: true, replayed: true, manifest };
    }
  } });
  assert.equal(result.replayed, true);
  assert.deepEqual(result.migration, manifest);
});

test("disabled storage, conflict and transport failures cannot be reported as migration success", async () => {
  assert.equal((await runMigration({ store: { isEnabled: () => false }, options: parseArgs([]) })).ok, false);
  const failure = { ok: false, code: "RADAR_LEGACY_SNAPSHOT_CHANGED", error: "changed" };
  const store = { isEnabled: () => true, migrateFinancingRadarLegacyState: async () => failure };
  assert.equal(await runMigration({ store, options: execute, verifyWriteTarget: () => ({ ok: true }) }), failure);
  store.migrateFinancingRadarLegacyState = async () => { throw new Error("connection lost"); };
  await assert.rejects(runMigration({ store, options: execute, verifyWriteTarget: () => ({ ok: true }) }), /connection lost/);
});
