"use strict";

const { Result } = require("../../../shared/result.js");
const { loadPostgresSchemaMigrations } = require("./postgres-schema-migration-registry.js");
const {
  createPostgresCapabilityReadinessService
} = require("./postgres-capability-readiness-service.js");

function createPostgresSchemaReadinessService({
  query,
  rootDir,
  migrationsLoader = loadPostgresSchemaMigrations
} = {}) {
  if (typeof query !== "function") {
    throw new TypeError("Postgres schema readiness service requires query");
  }

  async function check() {
    try {
      const capabilities = await createPostgresCapabilityReadinessService({ query }).check({
        requireVectorInstalled: true
      });
      if (!capabilities.ok) {
        return Result.fail(capabilities.error, { capabilities });
      }
      const migrations = await migrationsLoader({ rootDir });
      const ids = migrations.map((migration) => migration.id);
      const result = await query(`
        SELECT migration_id, checksum
        FROM wiki_schema_migrations
        WHERE migration_id = ANY($1::text[])
        ORDER BY migration_id
      `, [ids]);
      const applied = new Map((result?.rows || []).map((row) => [
        String(row.migration_id),
        String(row.checksum)
      ]));
      const missing = migrations.filter((migration) => !applied.has(migration.id)).map(toSummary);
      const mismatched = migrations
        .filter((migration) => applied.has(migration.id) && applied.get(migration.id) !== migration.checksum)
        .map(toSummary);
      if (missing.length || mismatched.length) {
        return Result.fail("PostgreSQL schema migrations are not ready", {
          registryHead: migrations.at(-1)?.id || "",
          missing,
          mismatched
        });
      }
      return Result.ok({
        capabilities,
        registryHead: migrations.at(-1)?.id || "",
        appliedCount: migrations.length,
        missing: [],
        mismatched: []
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { check };
}

function toSummary(migration) {
  return { id: migration.id, checksum: migration.checksum };
}

module.exports = { createPostgresSchemaReadinessService };
