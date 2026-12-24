"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectFinancingRadarLegacySnapshot } = require("../radar-company/financing-radar-legacy-inspection.js");
const { stableHash } = require("../storage/postgres/postgres-wiki-utils.js");

const inspect = snapshot => inspectFinancingRadarLegacySnapshot(snapshot, {
  stableHash, candidateKey: value => value.id, runKey: value => value.id
});

test("legacy inspection retains both sources instead of hiding embedded records behind empty split arrays", () => {
  const snapshot = { financingRadar: { candidates: [{ id: "old", autoIngestAttempts: 9 }] }, financingRadarCandidates: [] };
  const before = structuredClone(snapshot);
  const report = inspect(snapshot);
  assert.equal(report.requiresReconciliation, true);
  assert.equal(report.sources["financingRadar.candidates"].count, 1);
  assert.equal(report.sources.financingRadarCandidates.count, 0);
  assert.equal(report.collections.candidates[0].data.autoIngestAttempts, 9);
  assert.ok(report.conflicts.some(value => value.code === "divergent-collections"));
  report.collections.candidates[0].data.autoIngestAttempts = 0;
  assert.deepEqual(snapshot, before);
});

test("matching projections retain provenance without reporting duplicate records across sources", () => {
  const candidate = { id: "one", workflow: { outcome: "published" } };
  const report = inspect({ financingRadar: { candidates: [candidate] }, financingRadarCandidates: [candidate] });
  assert.equal(report.requiresReconciliation, false);
  assert.equal(report.collections.candidates.length, 1);
  assert.deepEqual(report.collections.candidates[0].paths, ["financingRadar.candidates[0]", "financingRadarCandidates[0]"]);
});

test("identity collisions and different task bindings require reconciliation", () => {
  const report = inspect({
    financingRadar: { candidates: [{ id: "one", autoIngestJobId: "old" }], runs: [{ id: "scan", status: "failed" }] },
    financingRadarCandidates: [{ id: "one", autoIngestJobId: "new" }],
    financingRadarRuns: [{ id: "scan", status: "succeeded" }]
  });
  assert.equal(report.conflicts.filter(value => value.code === "conflicting-record").length, 2);
  assert.equal(report.requiresReconciliation, true);
});

test("duplicate identities within one source and malformed data cannot silently pass inspection", () => {
  const report = inspect({ financingRadarCandidates: [{ id: "same" }, { id: "same" }, null, [], {}], financingRadarRuns: null });
  assert.deepEqual(report.conflicts.map(value => value.code), [
    "duplicate-identity", "invalid-record", "invalid-record", "missing-identity", "invalid-collection"
  ]);
  assert.equal(report.sources.financingRadarRuns.count, null);
});

test("snapshot fingerprint is stable for object key ordering and changes for budget, binding or source changes", () => {
  const original = { financingRadarCandidates: [{ id: "one", attempts: 2 }], financingRadar: { lookbackDays: 7 } };
  const reordered = { financingRadar: { lookbackDays: 7 }, financingRadarCandidates: [{ attempts: 2, id: "one" }] };
  assert.equal(inspect(original).fingerprint, inspect(reordered).fingerprint);
  for (const patch of [{ attempts: 3 }, { autoIngestJobId: "new" }, { sourceUrl: "https://example.org" }]) {
    const changed = structuredClone(original);
    Object.assign(changed.financingRadarCandidates[0], patch);
    assert.notEqual(inspect(original).fingerprint, inspect(changed).fingerprint);
  }
});
