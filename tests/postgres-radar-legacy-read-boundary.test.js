"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarStore } = require("../storage/postgres/postgres-radar-store.js");

function fixture({ app = {}, meta = {}, candidates = [], runs = [], available = true } = {}) {
  const statements = [];
  const store = createPostgresRadarStore({
    stableHash: value => JSON.stringify(value), ensureSchema: async () => {}, getPool: async () => available ? {} : null,
    readCompanyEntryRefs: () => assert.fail("legacy status fallback must not query company state"),
    query: async sql => {
      statements.push(sql);
      assert.match(sql.trim(), /^(SELECT|WITH)/);
      if (sql.includes("wiki_app_state")) return { rows: Object.entries(app).map(([key, value]) => ({ key, value })) };
      if (sql.includes("wiki_financing_radar_state")) return { rows: [{ data: structuredClone(meta) }] };
      const values = sql.includes("wiki_financing_radar_candidates") ? candidates : runs;
      if (sql.includes("COUNT(*)::int AS total FROM")) return { rows: [{ total: values.length }] };
      return { rows: values.map(data => ({ data })) };
    }
  });
  return { store, statements };
}

test("legacy-only candidate data requires explicit migration and remains inspectable without writes", async () => {
  for (const app of [{ financingRadar: { candidates: [{ id: "old" }], runs: [] } },
    { financingRadarCandidates: [{ id: "old" }], financingRadarRuns: [] }]) {
    const { store } = fixture({ app });
    for (const read of [store.readFinancingRadarState, store.readFinancingRadarStatusState]) {
      await assert.rejects(read(), { code: "RADAR_LEGACY_MIGRATION_REQUIRED", legacyCandidates: 1, legacyRuns: 0 });
    }
    const report = await store.inspectFinancingRadarLegacyState();
    assert.deepEqual(report.snapshot, app);
    assert.equal(report.candidates, 1);
    assert.equal(report.runs, 0);
    assert.equal(report.inspection.version, 1);
    assert.equal(report.inspection.collections.candidates.length, 1);
    assert.equal(report.inspection.requiresReconciliation, false);
  }
});

test("authoritative empty collections never borrow legacy candidates or runs", async () => {
  const app = { financingRadar: { lookbackDays: 7, candidates: [{ id: "old" }], runs: [{ id: "old-run" }] } };
  const onlyRun = await fixture({ app, meta: { lookbackDays: 7 }, runs: [{ id: "current-run" }] }).store.readFinancingRadarState();
  assert.deepEqual(onlyRun.candidates, []);
  assert.deepEqual(onlyRun.runs, [{ id: "current-run" }]);
  assert.equal(onlyRun.lookbackDays, 7);
  const onlyCandidate = await fixture({ app, meta: { lookbackDays: 7 }, candidates: [{ id: "current" }] }).store.readFinancingRadarState();
  assert.deepEqual(onlyCandidate.candidates, [{ id: "current" }]);
  assert.deepEqual(onlyCandidate.runs, []);
  assert.deepEqual(await fixture().store.readFinancingRadarState(), { candidates: [], runs: [] });
});

test("missing database pool is unavailable rather than an empty or legacy status response", async () => {
  await assert.rejects(fixture({ available: false }).store.readFinancingRadarStatusState(), { code: "RADAR_STORAGE_UNAVAILABLE" });
});

test("legacy inspection uses persistence keys and exposes records masked by split projection precedence", async () => {
  const sourceUrl = "https://example.org/funding";
  const app = {
    financingRadar: { candidates: [{ id: "first", sourceUrl }, { id: "second", sourceUrl }] },
    financingRadarCandidates: []
  };
  const { store, statements } = fixture({ app });
  const report = await store.inspectFinancingRadarLegacyState();
  assert.equal(report.candidates, 0);
  assert.equal(report.inspection.sources["financingRadar.candidates"].count, 2);
  assert.equal(report.inspection.requiresReconciliation, true);
  assert.deepEqual(report.inspection.conflicts.map(value => value.code), [
    "duplicate-identity", "conflicting-record", "divergent-collections"
  ]);
  assert.equal(report.inspection.collections.candidates[0].key, sourceUrl);
  assert.deepEqual(report.snapshot, app);
  assert.equal(statements.some(sql => /(?:INSERT|UPDATE|DELETE)/.test(sql)), false);
});

test("completed migration permits authoritative empty tables without resurrecting old snapshots", async () => {
  const app = { financingRadarCandidates: [{ id: "deleted" }],
    "financingRadarLegacyMigration:v1": { version: 1, status: "completed", fingerprint: "source", candidateKeys: ["deleted"], runKeys: [] } };
  const state = await fixture({ app }).store.readFinancingRadarState();
  assert.deepEqual(state.candidates, []);
  assert.deepEqual(state.runs, []);
  const report = await fixture({ app }).store.inspectFinancingRadarLegacyState();
  assert.equal(report.migration.fingerprint, "source");
  assert.equal(report.migrationStatus, "completed");
  assert.deepEqual(report.snapshot, { financingRadarCandidates: [{ id: "deleted" }] });
});

test("inspection distinguishes absent and invalid migration records without changing source fingerprint", async () => {
  const app = { financingRadarCandidates: [{ id: "historic" }] };
  const before = await fixture({ app }).store.inspectFinancingRadarLegacyState();
  assert.equal(before.migrationStatus, "absent");
  for (const migration of [null, false, {}, { version: 1, status: "started" }]) {
    const after = await fixture({ app: { ...app, "financingRadarLegacyMigration:v1": migration } }).store.inspectFinancingRadarLegacyState();
    assert.equal(after.migrationStatus, "invalid");
    assert.equal(after.inspection.fingerprint, before.inspection.fingerprint);
  }
});
