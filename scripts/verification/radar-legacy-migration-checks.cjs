"use strict";
const assert = require("node:assert/strict");
const { createPostgresRadarLegacyMigrationStore, LEGACY_MIGRATION_KEY } = require("../../storage/postgres/radar/postgres-radar-legacy-migration-store.js");
const { stableHash, dateOrNull, writeAppStateValueWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { writeStdout } = require("../../shared/cli-output.js");

async function verifyLegacyMigration({ query, withClient }) {
  const options = { stableHash, dateOrNull };
  const store = createPostgresRadarLegacyMigrationStore({ withClient, options, writeAppStateValueWithClient });
  const seed = async name => {
    const snapshot = {
      financingRadarCandidates: [{ storageKey: name, companyName: name, autoIngestAttempts: 11, autoIngestJobId: "historic-job" }],
      financingRadarRuns: [{ id: `${name}-scan`, status: "failed" }]
    };
    await query("DELETE FROM wiki_app_state WHERE key = ANY($1::text[])",
      [["financingRadar", "financingRadarCandidates", "financingRadarRuns", LEGACY_MIGRATION_KEY, "financingRadarLegacySnapshot:v1"]]);
    await withClient(async client => {
      for (const [key, value] of Object.entries(snapshot)) await writeAppStateValueWithClient(client, key, value);
    });
    return { expectedFingerprint: stableHash({ version: 1, snapshot }), snapshot };
  };
  const concurrent = await seed("legacy-migration-concurrent");
  const results = await Promise.all([
    store.migrateFinancingRadarLegacyState(concurrent), store.migrateFinancingRadarLegacyState(concurrent)
  ]);
  assert.ok(results.every(result => result.ok));
  assert.equal(results.filter(result => result.replayed).length, 1);
  const imported = await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-concurrent"]);
  assert.equal(imported.rows[0].data.autoIngestAttempts, 11);
  assert.equal(imported.rows[0].data.autoIngestJobId, "historic-job");
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-concurrent"]);
  assert.equal((await store.migrateFinancingRadarLegacyState(concurrent)).replayed, true);
  assert.equal((await query("SELECT 1 FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-concurrent"])).rows.length, 0);

  const rollback = await seed("legacy-migration-rollback");
  const failing = createPostgresRadarLegacyMigrationStore({ withClient, options,
    writeAppStateValueWithClient: async (tx, key, value) => {
      if (key === LEGACY_MIGRATION_KEY) throw new Error("injected manifest failure");
      await writeAppStateValueWithClient(tx, key, value);
    } });
  await assert.rejects(failing.migrateFinancingRadarLegacyState(rollback), /injected manifest failure/);
  assert.equal((await query("SELECT 1 FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-rollback"])).rows.length, 0);
  assert.equal((await query("SELECT 1 FROM wiki_financing_radar_runs WHERE run_key=$1", ["legacy-migration-rollback-scan"])).rows.length, 0);
  assert.equal((await query("SELECT 1 FROM wiki_app_state WHERE key=$1", [LEGACY_MIGRATION_KEY])).rows.length, 0);
  assert.equal((await query("SELECT 1 FROM wiki_app_state WHERE key='financingRadarLegacySnapshot:v1'")).rows.length, 0);

  const uncertain = await seed("legacy-migration-uncertain");
  const lostResponse = createPostgresRadarLegacyMigrationStore({ options, writeAppStateValueWithClient,
    withClient: async fn => { await withClient(fn); throw new Error("injected response loss after commit"); } });
  await assert.rejects(lostResponse.migrateFinancingRadarLegacyState(uncertain), /response loss/);
  assert.equal((await store.migrateFinancingRadarLegacyState(uncertain)).replayed, true);
  assert.equal((await query("SELECT 1 FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-uncertain"])).rows.length, 1);

  const changed = await seed("legacy-migration-changed");
  await query("UPDATE wiki_app_state SET value='[]'::jsonb WHERE key='financingRadarCandidates'");
  assert.equal((await store.migrateFinancingRadarLegacyState(changed)).code, "RADAR_LEGACY_SNAPSHOT_CHANGED");
  assert.equal((await query("SELECT 1 FROM wiki_financing_radar_candidates WHERE candidate_key=$1", ["legacy-migration-changed"])).rows.length, 0);
  writeStdout("PASS explicit legacy migration serializes concurrent imports, preserves budgets, rolls back manifest failure and never resurrects deleted rows after replay or response loss");
}

module.exports = { verifyLegacyMigration };
