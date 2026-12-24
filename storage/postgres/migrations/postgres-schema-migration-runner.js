"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

const MIGRATION_TABLE = "wiki_schema_migrations";
const DEFAULT_ADVISORY_LOCK_KEY = 76190719001;

function createPostgresSchemaMigrationRunner({
  pool,
  migrations = [],
  advisoryLockKey = DEFAULT_ADVISORY_LOCK_KEY,
  now = () => Date.now()
} = {}) {
  if (!pool?.connect) throw new TypeError("Postgres migration runner requires pool.connect");
  const orderedMigrations = validateMigrations(migrations);

  async function run({ apply = false } = {}) {
    try {
      return Result.ok(await runLockedMigrations({
        pool,
        orderedMigrations,
        advisoryLockKey,
        apply,
        now
      }));
    } catch (error) {
      return Result.fail(error, { apply: Boolean(apply) });
    }
  }

  return { run };
}

async function runLockedMigrations({ pool, orderedMigrations, advisoryLockKey, apply, now }) {
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    await client.query("SELECT pg_advisory_lock($1::bigint)", [advisoryLockKey]);
    lockAcquired = true;
    const migrationTableExists = await hasMigrationTable(client);
    if (apply && !migrationTableExists) await ensureMigrationTable(client);
    const applied = migrationTableExists || apply
      ? await readAppliedMigrations(client)
      : new Map();
    const validation = validateAppliedMigrations(orderedMigrations, applied);
    const pending = orderedMigrations.filter((migration) => !applied.has(migration.id));
    const result = {
      apply: Boolean(apply),
      currentHead: validation.currentHead,
      registryHead: orderedMigrations.at(-1)?.id || "",
      appliedCount: applied.size,
      pendingCount: pending.length,
      pending: pending.map(toMigrationSummary),
      unknownApplied: validation.unknownApplied
    };
    if (!apply) return result;
    const executed = [];
    for (const migration of pending) {
      executed.push(await applyMigration(client, migration, now));
    }
    return {
      ...result,
      currentHead: executed.at(-1)?.id || validation.currentHead,
      appliedCount: applied.size + executed.length,
      pendingCount: 0,
      pending: [],
      executed
    };
  } finally {
    if (lockAcquired) {
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [advisoryLockKey]).catch(() => {});
    }
    client.release();
  }
}

async function hasMigrationTable(client) {
  const result = await client.query("SELECT to_regclass($1) AS table_name", [MIGRATION_TABLE]);
  return Boolean(result?.rows?.[0]?.table_name);
}

async function ensureMigrationTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (
      migration_id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      execution_ms INTEGER NOT NULL DEFAULT 0,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function readAppliedMigrations(client) {
  const result = await client.query(`
    SELECT migration_id, checksum, description, execution_ms, applied_at
    FROM ${MIGRATION_TABLE}
    ORDER BY migration_id
  `);
  return new Map((result?.rows || []).map((row) => [String(row.migration_id), row]));
}

function validateAppliedMigrations(migrations, applied) {
  const registry = new Map(migrations.map((migration) => [migration.id, migration]));
  const unknownApplied = [];
  let currentHead = "";
  for (const [id, record] of applied) {
    const migration = registry.get(id);
    if (!migration) {
      unknownApplied.push(id);
      continue;
    }
    if (String(record.checksum) !== migration.checksum) {
      throw new Error(`Applied migration checksum mismatch: ${id}`);
    }
    if (!currentHead || id > currentHead) currentHead = id;
  }
  return { currentHead, unknownApplied };
}

async function applyMigration(client, migration, now) {
  const startedAt = now();
  try {
    return await withTransaction(client, async (tx) => {
      await tx.query(migration.sql);
      const executionMs = Math.max(0, Math.round(now() - startedAt));
      await tx.query(`
        INSERT INTO ${MIGRATION_TABLE} (
          migration_id, checksum, description, execution_ms
        ) VALUES ($1, $2, $3, $4)
      `, [migration.id, migration.checksum, migration.description, executionMs]);
      return { ...toMigrationSummary(migration), executionMs };
    });
  } catch (error) {
    throw new Error(`Postgres migration failed: ${migration.id}`, { cause: error });
  }
}

function validateMigrations(migrations) {
  const ordered = [...migrations].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const ids = new Set();
  for (const migration of ordered) {
    const id = String(migration?.id || "").trim();
    if (!/^\d{12,}_[a-z0-9_]+$/.test(id)) throw new Error(`Invalid Postgres migration id: ${id}`);
    if (ids.has(id)) throw new Error(`Duplicate Postgres migration id: ${id}`);
    if (!String(migration.sql || "").trim()) throw new Error(`Postgres migration SQL is empty: ${id}`);
    if (!/^[a-f0-9]{64}$/.test(String(migration.checksum || ""))) {
      throw new Error(`Invalid Postgres migration checksum: ${id}`);
    }
    ids.add(id);
  }
  return ordered;
}

function toMigrationSummary(migration) {
  return {
    id: migration.id,
    checksum: migration.checksum,
    description: migration.description
  };
}

module.exports = {
  DEFAULT_ADVISORY_LOCK_KEY,
  MIGRATION_TABLE,
  createPostgresSchemaMigrationRunner,
  validateAppliedMigrations,
  validateMigrations
};
