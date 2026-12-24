"use strict";

const { Result } = require("../../../shared/result.js");
const { createPostgresSchemaMigrationRunner } = require("./postgres-schema-migration-runner.js");
const { loadPostgresSchemaMigrations } = require("./postgres-schema-migration-registry.js");
const {
  createPostgresCapabilityReadinessService
} = require("./postgres-capability-readiness-service.js");

function createPostgresSchemaMigrationService({
  pool,
  rootDir,
  migrationsLoader = loadPostgresSchemaMigrations
} = {}) {
  if (!pool) throw new TypeError("Postgres schema migration service requires a pool");

  async function run({ apply = false, requireCurrent = false, requiredTables = [] } = {}) {
    try {
      const capabilityService = createPostgresCapabilityReadinessService({
        query: pool.query.bind(pool)
      });
      let capabilities = await capabilityService.check({ requireVectorInstalled: requireCurrent });
      if (!capabilities.ok) {
        return Result.fail(capabilities.error, {
          capabilities,
          tables: 0,
          requiredTables: 0,
          missingTables: []
        });
      }
      const migrations = await migrationsLoader({ rootDir });
      const migration = await createPostgresSchemaMigrationRunner({ pool, migrations }).run({ apply });
      if (!migration.ok) {
        return Result.fail(migration.error, {
          capabilities,
          migration,
          tables: 0,
          requiredTables: 0,
          missingTables: []
        });
      }
      if (apply) {
        capabilities = await capabilityService.check({ requireVectorInstalled: true });
        if (!capabilities.ok) {
          return Result.fail(capabilities.error, {
            capabilities,
            migration,
            tables: 0,
            requiredTables: 0,
            missingTables: []
          });
        }
      }
      if (requireCurrent && (migration.pendingCount > 0 || migration.unknownApplied.length > 0)) {
        return Result.fail("PostgreSQL schema migrations do not match the current registry", {
          migration,
          tables: 0,
          requiredTables: 0,
          missingTables: []
        });
      }
      const tableCheck = await inspectRequiredTables(pool, requiredTables);
      if (tableCheck.missing.length) {
        return Result.fail("Required PostgreSQL tables are missing", {
          migration,
          capabilities,
          tables: tableCheck.total,
          requiredTables: tableCheck.found.length,
          missingTables: tableCheck.missing
        });
      }
      return Result.ok({
        capabilities,
        migration,
        tables: tableCheck.total,
        requiredTables: tableCheck.found.length,
        missingTables: []
      });
    } catch (error) {
      return Result.fail(error, { tables: 0, requiredTables: 0, missingTables: [] });
    }
  }

  return { run };
}

async function inspectRequiredTables(pool, requiredTables = []) {
  const tables = Array.from(new Set(requiredTables.map(String).filter(Boolean)));
  const result = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = current_schema()
      AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  const available = (result?.rows || []).map((row) => String(row.table_name));
  const availableSet = new Set(available);
  const found = tables.filter((table) => availableSet.has(table));
  return {
    total: available.length,
    found,
    missing: tables.filter((table) => !availableSet.has(table))
  };
}

module.exports = {
  createPostgresSchemaMigrationService,
  inspectRequiredTables
};
