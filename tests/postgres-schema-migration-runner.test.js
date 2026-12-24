"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresSchemaMigrationRunner,
  validateMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-runner.js");

const CHECKSUM_A = "a".repeat(64);
const CHECKSUM_B = "b".repeat(64);

test("migration runner plans pending migrations without executing schema SQL", async () => {
  const harness = createHarness();
  const runner = createPostgresSchemaMigrationRunner({
    pool: harness.pool,
    migrations: createMigrations()
  });

  const result = await runner.run();

  assert.equal(result.apply, false);
  assert.equal(result.pendingCount, 2);
  assert.deepEqual(result.pending.map((item) => item.id), [
    "202607190001_first",
    "202607190002_second"
  ]);
  assert.deepEqual(harness.schemaSql, []);
  assert.equal(harness.migrationTableCreates, 0);
  assert.equal(harness.released, 1);
});

test("migration runner applies each migration once in its own transaction", async () => {
  const harness = createHarness();
  const runner = createPostgresSchemaMigrationRunner({
    pool: harness.pool,
    migrations: createMigrations(),
    now: sequenceClock([100, 106, 200, 209])
  });

  const applied = await runner.run({ apply: true });
  const repeated = await runner.run({ apply: true });

  assert.equal(applied.pendingCount, 0);
  assert.equal(applied.appliedCount, 2);
  assert.deepEqual(applied.executed.map((item) => item.id), [
    "202607190001_first",
    "202607190002_second"
  ]);
  assert.deepEqual(harness.schemaSql, ["SELECT 'first'", "SELECT 'second'"]);
  assert.equal(harness.commands.filter((command) => command === "BEGIN").length, 2);
  assert.equal(harness.commands.filter((command) => command === "COMMIT").length, 2);
  assert.equal(repeated.executed.length, 0);
  assert.equal(repeated.pendingCount, 0);
});

test("migration runner fails closed on an applied checksum mismatch", async () => {
  const harness = createHarness({
    applied: [{
      migration_id: "202607190001_first",
      checksum: "f".repeat(64),
      description: "old"
    }]
  });
  const runner = createPostgresSchemaMigrationRunner({
    pool: harness.pool,
    migrations: createMigrations()
  });

  const result = await runner.run();
  assert.equal(result.ok, false);
  assert.match(result.error, /checksum mismatch/);
  assert.deepEqual(harness.schemaSql, []);
});

test("migration runner rolls back a failed migration and stops", async () => {
  const harness = createHarness({ failSql: "SELECT 'first'" });
  const runner = createPostgresSchemaMigrationRunner({
    pool: harness.pool,
    migrations: createMigrations()
  });

  const result = await runner.run({ apply: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /202607190001_first/);
  assert.equal(harness.commands.includes("ROLLBACK"), true);
  assert.equal(harness.commands.includes("COMMIT"), false);
  assert.equal(harness.applied.length, 0);
  assert.deepEqual(harness.schemaSql, ["SELECT 'first'"]);
});

test("migration registry validation rejects duplicate and malformed ids", () => {
  assert.throws(() => validateMigrations([
    { id: "bad", checksum: CHECKSUM_A, sql: "SELECT 1" }
  ]), /Invalid Postgres migration id/);
  assert.throws(() => validateMigrations([
    { id: "202607190001_same", checksum: CHECKSUM_A, sql: "SELECT 1" },
    { id: "202607190001_same", checksum: CHECKSUM_B, sql: "SELECT 2" }
  ]), /Duplicate Postgres migration id/);
});

function createMigrations() {
  return [
    {
      id: "202607190002_second",
      checksum: CHECKSUM_B,
      description: "second",
      sql: "SELECT 'second'"
    },
    {
      id: "202607190001_first",
      checksum: CHECKSUM_A,
      description: "first",
      sql: "SELECT 'first'"
    }
  ];
}

function createHarness({ applied = [], failSql = "" } = {}) {
  const rows = applied.map((item) => ({ ...item }));
  const schemaSql = [];
  const commands = [];
  let released = 0;
  let migrationTableCreates = 0;
  const client = {
    async query(sql, params = []) {
      const text = String(sql).trim();
      if (text === failSql) {
        schemaSql.push(text);
        throw new Error("simulated migration failure");
      }
      if (/^SELECT pg_advisory_(?:un)?lock/.test(text)) return { rows: [] };
      if (text === "SELECT to_regclass($1) AS table_name") {
        return { rows: [{ table_name: rows.length ? "wiki_schema_migrations" : null }] };
      }
      if (text.startsWith("CREATE TABLE IF NOT EXISTS wiki_schema_migrations")) {
        migrationTableCreates += 1;
        return { rows: [] };
      }
      if (text.startsWith("SELECT migration_id")) return { rows: rows.map((item) => ({ ...item })) };
      if (text.startsWith("INSERT INTO wiki_schema_migrations")) {
        rows.push({
          migration_id: params[0],
          checksum: params[1],
          description: params[2],
          execution_ms: params[3]
        });
        return { rowCount: 1 };
      }
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(text)) {
        commands.push(text);
        return { rows: [] };
      }
      schemaSql.push(text);
      return { rows: [] };
    },
    release() {
      released += 1;
    }
  };
  return {
    applied: rows,
    schemaSql,
    commands,
    get released() {
      return released;
    },
    get migrationTableCreates() {
      return migrationTableCreates;
    },
    pool: { connect: async () => client }
  };
}

function sequenceClock(values) {
  const queue = [...values];
  return () => queue.shift() ?? values.at(-1) ?? 0;
}
