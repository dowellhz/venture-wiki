"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { inspectFinancingRadarLegacySnapshot } = require("../../../radar-company/financing-radar-legacy-inspection.js");
const { radarCandidateIdentityKey } = require("../../../radar-company/candidate-utils.js");
const {
  radarCandidateKey, radarRunKey, insertRadarCandidateWithClient, upsertRadarRunWithClient
} = require("./postgres-financing-radar-state-projection.js");

const LEGACY_MIGRATION_KEY = "financingRadarLegacyMigration:v1";
const LEGACY_SNAPSHOT_KEY = "financingRadarLegacySnapshot:v1";
const LEGACY_STATE_KEYS = ["financingRadar", "financingRadarCandidates", "financingRadarRuns"];

function isCompletedRadarLegacyMigration(value) {
  return value?.version === 1 && value.status === "completed"
    && typeof value.fingerprint === "string" && value.fingerprint.length > 0
    && Array.isArray(value.candidateKeys) && Array.isArray(value.runKeys);
}

function createPostgresRadarLegacyMigrationStore({
  query,
  withClient,
  options,
  writeAppStateValueWithClient = writeLegacyStateWithClient
}) {
  async function inspectFinancingRadarLegacyState() {
    const result = await query("SELECT key, value FROM wiki_app_state WHERE key = ANY($1::text[])",
      [[...LEGACY_STATE_KEYS, LEGACY_MIGRATION_KEY]]);
    const app = Object.fromEntries((result?.rows || []).map(row => [row.key, row.value]));
    const snapshot = Object.fromEntries(LEGACY_STATE_KEYS.filter(key => key in app).map(key => [key, app[key]]));
    const inspection = inspectFinancingRadarLegacySnapshot(snapshot, {
      stableHash: options.stableHash,
      candidateKey: candidate => radarCandidateKey(candidate, options),
      runKey: run => radarRunKey(run, options)
    });
    const migration = app[LEGACY_MIGRATION_KEY];
    const projected = projectLegacyCollections(snapshot);
    return {
      snapshot,
      candidates: projected.candidates.length,
      runs: projected.runs.length,
      inspection,
      migration: migration ?? null,
      migrationStatus: !(LEGACY_MIGRATION_KEY in app) ? "absent"
        : isCompletedRadarLegacyMigration(migration) ? "completed" : "invalid"
    };
  }
  async function migrateFinancingRadarLegacyState({ expectedFingerprint } = {}) {
    if (typeof expectedFingerprint !== "string" || !expectedFingerprint) {
      return Result.fail("迁移必须指定检查快照的指纹", { code: "RADAR_LEGACY_FINGERPRINT_REQUIRED" });
    }
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      // Explicit maintenance operation: bounded table locks also protect absent keys/rows.
      await tx.query("SET LOCAL lock_timeout = '5s'");
      await tx.query("SET LOCAL statement_timeout = '30s'");
      await tx.query("LOCK TABLE wiki_app_state IN EXCLUSIVE MODE");
      const state = await tx.query("SELECT key, value FROM wiki_app_state WHERE key = ANY($1::text[])",
        [[...LEGACY_STATE_KEYS, LEGACY_MIGRATION_KEY]]);
      const app = Object.fromEntries(state.rows.map(row => [row.key, row.value]));
      const previous = app[LEGACY_MIGRATION_KEY];
      if (previous !== undefined) {
        if (!isCompletedRadarLegacyMigration(previous) || previous.fingerprint !== expectedFingerprint) {
          return rollback(Result.fail("已有迁移记录不匹配，需先对账", { code: "RADAR_LEGACY_MANIFEST_CONFLICT" }));
        }
        // Never examine missing current rows as permission to reimport after deletion.
        return Result.ok({ replayed: true, manifest: previous });
      }
      const snapshot = Object.fromEntries(LEGACY_STATE_KEYS.filter(key => key in app).map(key => [key, app[key]]));
      if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > 16 * 1024 * 1024) {
        return rollback(Result.fail("历史快照超过单次迁移上限", { code: "RADAR_LEGACY_MIGRATION_LIMIT" }));
      }
      const inspection = inspectFinancingRadarLegacySnapshot(snapshot, {
        stableHash: options.stableHash,
        candidateKey: candidate => radarCandidateKey(candidate, options),
        runKey: run => radarRunKey(run, options)
      });
      if (inspection.fingerprint !== expectedFingerprint) {
        return rollback(Result.fail("历史快照已经变化，请重新检查", { code: "RADAR_LEGACY_SNAPSHOT_CHANGED" }));
      }
      if (inspection.requiresReconciliation) {
        return rollback(Result.fail("历史快照存在未解决冲突", { code: "RADAR_LEGACY_RECONCILIATION_REQUIRED", conflicts: inspection.conflicts }));
      }
      const { candidates, runs } = inspection.collections;
      if (candidates.length + runs.length > 5000) {
        return rollback(Result.fail("历史记录超过单次迁移上限", { code: "RADAR_LEGACY_MIGRATION_LIMIT" }));
      }
      await tx.query("LOCK TABLE wiki_financing_radar_candidates, wiki_financing_radar_runs IN EXCLUSIVE MODE");
      const currentCandidates = await tx.query("SELECT candidate_key AS key, data FROM wiki_financing_radar_candidates");
      const currentRuns = await tx.query("SELECT run_key AS key, data FROM wiki_financing_radar_runs");
      const conflicts = [
        ...compareRecords(candidates, currentCandidates.rows, "candidate", options.stableHash),
        ...compareRecords(runs, currentRuns.rows, "run", options.stableHash)
      ];
      if (conflicts.length) {
        return rollback(Result.fail("历史记录与权威存储冲突", { code: "RADAR_LEGACY_RECONCILIATION_REQUIRED", conflicts }));
      }
      const existingCandidates = new Set(currentCandidates.rows.map(row => row.key));
      const existingRuns = new Set(currentRuns.rows.map(row => row.key));
      for (const [index, record] of candidates.entries()) {
        if (!existingCandidates.has(record.key)) {
          const saved = await insertRadarCandidateWithClient(tx, record.data, index, options);
          if (!saved) throw new Error("Legacy candidate insert was not confirmed");
        }
      }
      for (const [index, record] of runs.entries()) {
        if (!existingRuns.has(record.key)) {
          const saved = await upsertRadarRunWithClient(tx, record.data, index, { ...options, insertOnly: true });
          if (!saved) throw new Error("Legacy run insert was not confirmed");
        }
      }
      const clock = await tx.query("SELECT clock_timestamp() AS completed_at");
      const manifest = {
        version: 1, status: "completed", fingerprint: expectedFingerprint,
        completedAt: clock.rows[0].completed_at,
        candidateKeys: candidates.map(record => record.key), runKeys: runs.map(record => record.key),
        importedCandidates: candidates.filter(record => !existingCandidates.has(record.key)).length,
        importedRuns: runs.filter(record => !existingRuns.has(record.key)).length,
        snapshotKey: LEGACY_SNAPSHOT_KEY
      };
      await writeAppStateValueWithClient(tx, LEGACY_SNAPSHOT_KEY, snapshot);
      await writeAppStateValueWithClient(tx, LEGACY_MIGRATION_KEY, manifest);
      return Result.ok({ replayed: false, manifest });
    }));
  }
  return { inspectFinancingRadarLegacyState, migrateFinancingRadarLegacyState };
}

function projectLegacyCollections(snapshot = {}) {
  const embedded = snapshot.financingRadar && typeof snapshot.financingRadar === "object"
    ? snapshot.financingRadar
    : {};
  return {
    candidates: Array.isArray(snapshot.financingRadarCandidates)
      ? snapshot.financingRadarCandidates
      : (Array.isArray(embedded.candidates) ? embedded.candidates : []),
    runs: Array.isArray(snapshot.financingRadarRuns)
      ? snapshot.financingRadarRuns
      : (Array.isArray(embedded.runs) ? embedded.runs : [])
  };
}

async function writeLegacyStateWithClient(client, key, value) {
  await client.query(`
    INSERT INTO wiki_app_state (key, value, updated_at)
    VALUES ($1, $2::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
  `, [key, JSON.stringify(value)]);
}

function compareRecords(records, current, kind, stableHash) {
  const byKey = new Map(current.map(row => [row.key, row.data]));
  const identities = new Map();
  if (kind === "candidate") {
    for (const row of [...current, ...records]) {
      const identity = radarCandidateIdentityKey(row.data);
      if (identity) {
        const keys = identities.get(identity) || new Set();
        keys.add(row.key);
        identities.set(identity, keys);
      }
    }
  }
  return records.flatMap(record => {
    const conflicts = [];
    const existing = byKey.get(record.key);
    const content = value => {
      if (kind !== "candidate") return value;
      const { storageKey, ...data } = value;
      return data;
    };
    if (existing && stableHash(content(existing)) !== stableHash(content(record.data))) {
      conflicts.push({ code: "authoritative-record-conflict", kind, key: record.key });
    }
    const identity = kind === "candidate" ? radarCandidateIdentityKey(record.data) : "";
    if (identity && identities.get(identity).size > 1) {
      conflicts.push({ code: "ambiguous-persistence-identity", kind, key: record.key, keys: [...identities.get(identity)] });
    }
    return conflicts;
  });
}

module.exports = { createPostgresRadarLegacyMigrationStore, LEGACY_MIGRATION_KEY, LEGACY_SNAPSHOT_KEY, LEGACY_STATE_KEYS, isCompletedRadarLegacyMigration };
