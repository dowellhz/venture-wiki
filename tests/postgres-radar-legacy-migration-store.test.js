"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarLegacyMigrationStore, LEGACY_MIGRATION_KEY } = require("../storage/postgres/radar/postgres-radar-legacy-migration-store.js");
const { stableHash, dateOrNull } = require("../storage/postgres/postgres-wiki-utils.js");

function fixture({ snapshot = {}, candidates = [], runs = [], manifest, failSave = false } = {}) {
  const statements = [];
  const saved = [];
  const client = { query: async (sql, params) => {
    statements.push(sql.trim());
    if (sql.includes("SELECT key, value")) return { rows: Object.entries({ ...snapshot,
      ...(manifest ? { [LEGACY_MIGRATION_KEY]: manifest } : {}) }).map(([key, value]) => ({ key, value })) };
    if (sql.includes("SELECT candidate_key")) return { rows: candidates };
    if (sql.includes("SELECT run_key")) return { rows: runs };
    if (sql.includes("INSERT INTO wiki_financing_radar")) return { rows: [{ data: JSON.parse(params.at(-1)) }] };
    if (sql.includes("clock_timestamp")) return { rows: [{ completed_at: "2026-09-28T00:00:00Z" }] };
    return { rows: [] };
  } };
  const store = createPostgresRadarLegacyMigrationStore({
    withClient: fn => fn(client), options: { stableHash, dateOrNull },
    writeAppStateValueWithClient: async (tx, key, value) => {
      assert.equal(tx, client);
      if (failSave) throw new Error("manifest unavailable");
      saved.push({ key, value });
    }
  });
  return { store, statements, saved, expectedFingerprint: stableHash({ version: 1, snapshot }) };
}

test("migration requires an inspected fingerprint before opening a transaction", async () => {
  const f = fixture();
  assert.equal((await f.store.migrateFinancingRadarLegacyState()).code, "RADAR_LEGACY_FINGERPRINT_REQUIRED");
  assert.deepEqual(f.statements, []);
});

test("changed snapshots and divergent projections roll back without importing", async () => {
  const snapshot = { financingRadar: { candidates: [{ storageKey: "old" }] }, financingRadarCandidates: [] };
  for (const [fingerprint, code] of [["stale", "RADAR_LEGACY_SNAPSHOT_CHANGED"],
    [stableHash({ version: 1, snapshot }), "RADAR_LEGACY_RECONCILIATION_REQUIRED"]]) {
    const f = fixture({ snapshot });
    assert.equal((await f.store.migrateFinancingRadarLegacyState({ expectedFingerprint: fingerprint })).code, code);
    assert.equal(f.statements.at(-1), "ROLLBACK");
    assert.equal(f.statements.some(sql => sql.includes("INSERT INTO")), false);
  }
});

test("import retains task and budget history and writes a completion manifest in the same transaction", async () => {
  const candidate = { storageKey: "one", companyName: "Example", autoIngestJobId: "old-job", autoIngestAttempts: 12 };
  const f = fixture({ snapshot: { financingRadarCandidates: [candidate], financingRadarRuns: [{ id: "scan" }] } });
  const result = await f.store.migrateFinancingRadarLegacyState(f);
  assert.equal(result.ok, true);
  assert.equal(result.manifest.importedCandidates, 1);
  assert.equal(result.manifest.importedRuns, 1);
  assert.deepEqual(f.saved[0].value.financingRadarCandidates[0], candidate);
  assert.equal(f.saved[0].key, result.manifest.snapshotKey);
  assert.equal(f.saved[1].key, LEGACY_MIGRATION_KEY);
  assert.equal(f.statements.at(-1), "COMMIT");
});

test("manifest write failure rolls back all candidate and run inserts", async () => {
  const f = fixture({ snapshot: { financingRadarCandidates: [{ storageKey: "one" }] }, failSave: true });
  await assert.rejects(f.store.migrateFinancingRadarLegacyState(f), /manifest unavailable/);
  assert.equal(f.statements.at(-1), "ROLLBACK");
  assert.equal(f.statements.includes("COMMIT"), false);
});

test("completed replay does not inspect or repopulate deleted rows", async () => {
  const manifest = { version: 1, status: "completed", fingerprint: "original", candidateKeys: ["deleted"], runKeys: [] };
  const f = fixture({ manifest });
  const result = await f.store.migrateFinancingRadarLegacyState({ expectedFingerprint: "original" });
  assert.equal(result.replayed, true);
  assert.equal(f.statements.some(sql => sql.includes("wiki_financing_radar_candidates")), false);
  assert.equal(f.saved.length, 0);
  assert.equal((await f.store.migrateFinancingRadarLegacyState({ expectedFingerprint: "changed" })).code, "RADAR_LEGACY_MANIFEST_CONFLICT");
});

test("authoritative content or alternate storage keys for the same identity prevent import", async () => {
  const sourceUrl = "https://example.org/funding";
  for (const candidates of [
    [{ key: "one", data: { storageKey: "one", sourceUrl, autoIngestAttempts: 9 } }],
    [{ key: "two", data: { storageKey: "two", sourceUrl } }]
  ]) {
    const f = fixture({ candidates, snapshot: { financingRadarCandidates: [{ storageKey: "one", sourceUrl }] } });
    assert.equal((await f.store.migrateFinancingRadarLegacyState(f)).code, "RADAR_LEGACY_RECONCILIATION_REQUIRED");
    assert.equal(f.statements.some(sql => sql.includes("INSERT INTO")), false);
  }
});

test("matching authoritative records are retained without rewriting their content", async () => {
  const f = fixture({ snapshot: { financingRadarCandidates: [{ storageKey: "one", companyName: "Example" }] },
    candidates: [{ key: "one", data: { companyName: "Example" } }] });
  const result = await f.store.migrateFinancingRadarLegacyState(f);
  assert.equal(result.ok, true);
  assert.equal(result.manifest.importedCandidates, 0);
  assert.equal(f.statements.some(sql => sql.includes("INSERT INTO")), false);
});

test("invalid completion records and oversized record batches require explicit reconciliation", async () => {
  const broken = fixture({ manifest: { version: 1, status: "started", fingerprint: "old" } });
  assert.equal((await broken.store.migrateFinancingRadarLegacyState({ expectedFingerprint: "old" })).code, "RADAR_LEGACY_MANIFEST_CONFLICT");
  const large = fixture({ snapshot: { financingRadarCandidates: Array.from({ length: 5001 }, (_, index) => ({ storageKey: `key-${index}` })) } });
  assert.equal((await large.store.migrateFinancingRadarLegacyState(large)).code, "RADAR_LEGACY_MIGRATION_LIMIT");
  assert.equal(large.statements.some(sql => sql.includes("wiki_financing_radar_candidates")), false);
});
