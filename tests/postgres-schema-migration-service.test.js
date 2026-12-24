"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresSchemaMigrationService
} = require("../storage/postgres/migrations/postgres-schema-migration-service.js");

const MIGRATION = {
  id: "202607190001_first",
  checksum: "a".repeat(64),
  description: "first",
  sql: "SELECT 1"
};

test("schema migration verification fails when a registered migration is pending", async () => {
  const service = createPostgresSchemaMigrationService({
    pool: createPlanPool(),
    migrationsLoader: async () => [MIGRATION]
  });

  const result = await service.run({ requireCurrent: true });

  assert.equal(result.ok, false);
  assert.match(result.error, /do not match/);
  assert.equal(result.migration.pendingCount, 1);
});

test("schema migration verification rejects migrations unknown to the current registry", async () => {
  const service = createPostgresSchemaMigrationService({
    pool: createPlanPool([
      {
        migration_id: MIGRATION.id,
        checksum: MIGRATION.checksum
      },
      {
        migration_id: "202607190002_future",
        checksum: "b".repeat(64)
      }
    ]),
    migrationsLoader: async () => [MIGRATION]
  });

  const result = await service.run({ requireCurrent: true });

  assert.equal(result.ok, false);
  assert.deepEqual(result.migration.unknownApplied, ["202607190002_future"]);
});

test("schema migration plan remains successful when currentness is not required", async () => {
  const service = createPostgresSchemaMigrationService({
    pool: createPlanPool(),
    migrationsLoader: async () => [MIGRATION]
  });

  const result = await service.run();

  assert.equal(result.ok, true);
  assert.equal(result.migration.pendingCount, 1);
});

test("schema migration verification reports total and required table counts", async () => {
  const service = createPostgresSchemaMigrationService({
    pool: createPlanPool([{
      migration_id: MIGRATION.id,
      checksum: MIGRATION.checksum
    }], ["wiki_entries", "wiki_drafts", "extra_table"]),
    migrationsLoader: async () => [MIGRATION]
  });

  const result = await service.run({
    requireCurrent: true,
    requiredTables: ["wiki_entries", "wiki_drafts"]
  });

  assert.equal(result.ok, true);
  assert.equal(result.tables, 3);
  assert.equal(result.requiredTables, 2);
});

function createPlanPool(applied = [], tables = []) {
  const client = {
    async query(sql) {
      const text = String(sql).trim();
      if (/^SELECT pg_advisory_(?:un)?lock/.test(text)) return { rows: [] };
      if (text === "SELECT to_regclass($1) AS table_name") {
        return { rows: [{ table_name: applied.length ? "wiki_schema_migrations" : null }] };
      }
      if (text.startsWith("SELECT migration_id")) return { rows: applied };
      throw new Error(`Unexpected SQL: ${text}`);
    },
    release() {}
  };
  return {
    connect: async () => client,
    query: async (sql) => {
      const text = String(sql);
      if (text.includes("pg_available_extensions")) {
        return {
          rows: [{
            server_version: "17.10",
            server_version_num: "170010",
            vector_available: true,
            vector_installed: true
          }]
        };
      }
      if (text.includes("information_schema.tables")) {
        return { rows: tables.map((table_name) => ({ table_name })) };
      }
      throw new Error(`Unexpected pool SQL: ${text.trim()}`);
    }
  };
}
