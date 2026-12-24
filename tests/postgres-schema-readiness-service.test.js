"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresSchemaReadinessService
} = require("../storage/postgres/migrations/postgres-schema-readiness-service.js");

const migrations = [
  { id: "202607190001_first", checksum: "a".repeat(64) },
  { id: "202607190002_second", checksum: "b".repeat(64) }
];

test("schema readiness accepts the exact registered migration set", async () => {
  const service = createPostgresSchemaReadinessService({
    query: createReadinessQuery(migrations),
    migrationsLoader: async () => migrations
  });

  const result = await service.check();

  assert.equal(result.ok, true);
  assert.equal(result.registryHead, "202607190002_second");
  assert.equal(result.appliedCount, 2);
});

test("schema readiness fails closed for missing or mismatched migrations", async () => {
  const service = createPostgresSchemaReadinessService({
    query: createReadinessQuery([
      { migration_id: migrations[0].id, checksum: "f".repeat(64) }
    ]),
    migrationsLoader: async () => migrations
  });

  const result = await service.check();

  assert.equal(result.ok, false);
  assert.deepEqual(result.missing.map((item) => item.id), ["202607190002_second"]);
  assert.deepEqual(result.mismatched.map((item) => item.id), ["202607190001_first"]);
});

test("schema readiness returns Result.fail when the migration table is unavailable", async () => {
  const service = createPostgresSchemaReadinessService({
    query: async () => {
      throw new Error("relation wiki_schema_migrations does not exist");
    },
    migrationsLoader: async () => migrations
  });

  const result = await service.check();

  assert.equal(result.ok, false);
  assert.match(result.error, /does not exist/);
});

test("schema readiness fails before migration checks when pgvector is unavailable", async () => {
  const service = createPostgresSchemaReadinessService({
    query: async (sql) => {
      if (String(sql).includes("pg_available_extensions")) {
        return {
          rows: [{
            server_version: "16.14",
            server_version_num: "160014",
            vector_available: false,
            vector_installed: false
          }]
        };
      }
      throw new Error("migration query must not run");
    },
    migrationsLoader: async () => migrations
  });

  const result = await service.check();

  assert.equal(result.ok, false);
  assert.match(result.error, /pgvector is unavailable/);
});

function createReadinessQuery(applied) {
  return async (sql) => {
    if (String(sql).includes("pg_available_extensions")) {
      return {
        rows: [{
          server_version: "17.10",
          server_version_num: "170010",
          vector_available: true,
          vector_installed: true
        }]
      };
    }
    return {
      rows: applied.map((migration) => ({
        migration_id: migration.migration_id || migration.id,
        checksum: migration.checksum
      }))
    };
  };
}
