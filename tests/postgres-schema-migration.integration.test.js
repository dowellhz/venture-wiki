"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresSchemaMigrationRunner
} = require("../storage/postgres/migrations/postgres-schema-migration-runner.js");
const {
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const databaseRequired = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("schema migrations apply and repeat against real PostgreSQL", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(
    databaseUrl,
    "POSTGRES_MIGRATION_TEST_DATABASE_URL is required when POSTGRES_MIGRATION_TEST_REQUIRED=1"
  );
  const { Pool } = require("pg");
  const adminPool = new Pool({ connectionString: databaseUrl });
  const migrationPool = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = `migration_test_${process.pid}_${Date.now()}`;
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const scopedPool = createSchemaScopedPool(migrationPool, schema);
  try {
    const migrations = await loadPostgresSchemaMigrations();
    const runner = createPostgresSchemaMigrationRunner({ pool: scopedPool, migrations });
    const concurrent = await Promise.all([
      runner.run({ apply: true }),
      runner.run({ apply: true })
    ]);
    const second = await runner.run({ apply: true });
    const records = await adminPool.query(`
      SELECT migration_id, checksum
      FROM "${schema}".wiki_schema_migrations
      ORDER BY migration_id
    `);
    const table = await adminPool.query(`
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_schema = $1
        AND table_name = 'wiki_entries'
    `, [schema]);

    assert.deepEqual(
      concurrent.filter((result) => result?.ok === false).map((result) => result.error),
      [],
      "concurrent migration runners must both complete successfully"
    );
    assert.equal(
      concurrent.reduce((sum, result) => sum + (result.executed?.length || 0), 0),
      migrations.length
    );
    assert.equal(concurrent.every((result) => result.pendingCount === 0), true);
    assert.equal(second.executed.length, 0);
    assert.equal(second.pendingCount, 0);
    assert.deepEqual(records.rows.map((row) => row.migration_id), migrations.map((item) => item.id));
    assert.deepEqual(table.rows, [{ table_schema: schema, table_name: "wiki_entries" }]);
    const client = await scopedPool.connect();
    try {
      await client.query(`
        INSERT INTO wiki_audit_events (id, event_type, event_at, detail)
        VALUES ('token-ledger-test', 'model.token_usage', now(), $1::jsonb)
      `, [JSON.stringify({
        type: "问答",
        operation: "qa",
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15
      })]);
      const beforeDelete = await client.query(`
        SELECT input_tokens, output_tokens, total_tokens, calls
        FROM wiki_token_usage_totals
        WHERE usage_type = '问答' AND operation = 'qa'
      `);
      await client.query("DELETE FROM wiki_audit_events WHERE id = 'token-ledger-test'");
      const afterDelete = await client.query(`
        SELECT input_tokens, output_tokens, total_tokens, calls
        FROM wiki_token_usage_totals
        WHERE usage_type = '问答' AND operation = 'qa'
      `);
      assert.deepEqual(beforeDelete.rows, afterDelete.rows);
      assert.equal(Number(afterDelete.rows[0].total_tokens), 15);
      assert.equal(Number(afterDelete.rows[0].calls), 1);
    } finally {
      client.release();
    }
  } finally {
    await migrationPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});

function createSchemaScopedPool(pool, schema) {
  return {
    async connect() {
      const client = await pool.connect();
      await client.query(`SET search_path TO "${schema}"`);
      return client;
    }
  };
}

test("search projection backfills and synchronizes both corpora", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(databaseUrl, "PostgreSQL test URL is required");
  const { Client } = require("pg");
  const c = new Client({ connectionString: databaseUrl });
  await c.connect();
  const schema = `search_projection_test_${process.pid}_${Date.now()}`;
  try {
    await c.query("BEGIN");
    await c.query(`CREATE SCHEMA "${schema}"`);
    await c.query(`SET LOCAL search_path TO "${schema}"`);
    await c.query(`CREATE TABLE wiki_entries(id text primary key,title text,status text,entry_type text,updated_at timestamptz,data jsonb);
    CREATE TABLE wiki_us_companies(id text primary key,title text,status text,summary text,website text,updated_at timestamptz,data jsonb);`);
    const entry = {
      id: "entry1", title: "Company", type: "公司", summary: "Summary",
      sections: { 核心业务: "创新药研发" }, aliases: ["Alias"],
      personProfile: { currentTitle: "CEO" }, sourceIds: ["s1"],
      rawMaterials: "raw content must not be indexed"
    };
    await c.query("INSERT INTO wiki_entries VALUES('entry1','Company','已发布','公司',now(),$1)", [entry]);
    await c.query("INSERT INTO wiki_us_companies VALUES('us1','Overseas','已发布','Summary','https://example.com',now(),$1)", [{
      nameEn: "Alpha", sections: { 业务: "quantum computing" }, auditTrace: "must not be indexed"
    }]);
    const migrations = await loadPostgresSchemaMigrations();
    await c.query(migrations.find((migration) => migration.id === "202609160001_search_read_projection").sql);
    const rows = (await c.query("SELECT * FROM wiki_search_documents ORDER BY resource_type")).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].data.rawMaterials, undefined);
    assert.equal(rows[1].data.auditTrace, undefined);
    assert.deepEqual(rows[0].data.sourceIds, ["s1"]);
    const search = (term) => c.query("SELECT resource_id, title FROM wiki_search_documents WHERE search_text ILIKE $1", [`%${term}%`]);
    assert.equal((await search("创新药")).rows[0].resource_id, "entry1");
    await c.query("UPDATE wiki_entries SET title='Updated',data=$1 WHERE id='entry1'", [{
      ...entry, sections: { 核心业务: "新能源" }, summary: "Updated summary"
    }]);
    assert.equal((await search("创新药")).rowCount, 0);
    assert.equal((await search("新能源")).rows[0].title, "Updated");
    await c.query("UPDATE wiki_entries SET id='entry2' WHERE id='entry1'");
    assert.equal((await search("新能源")).rows[0].resource_id, "entry2");
    await c.query("DELETE FROM wiki_entries WHERE id='entry2'");
    assert.equal((await c.query("SELECT * FROM wiki_search_documents WHERE resource_type='entry'")).rowCount, 0);
    await c.query("UPDATE wiki_us_companies SET summary='Changed summary' WHERE id='us1'");
    assert.equal((await c.query("SELECT data->>'summary' AS summary FROM wiki_search_documents WHERE resource_type='us_company'")).rows[0].summary, "Changed summary");
    await c.query("DELETE FROM wiki_us_companies WHERE id='us1'");
    assert.equal((await c.query("SELECT * FROM wiki_search_documents")).rowCount, 0);
  } finally {
    await c.query("ROLLBACK");
    await c.end();
  }
});

test("MCP authorization migration supports durable single-use credential exchange", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(databaseUrl, "PostgreSQL test URL is required");
  const { Pool } = require("pg");
  const { createPostgresMcpAuthorizationStore } = require("../storage/postgres/mcp/postgres-mcp-authorization-store.js");
  const pool = new Pool({ connectionString: databaseUrl, max: 3 });
  const schema = `mcp_auth_test_${process.pid}_${Date.now()}`;
  await pool.query(`CREATE SCHEMA "${schema}"`);
  const withClient = async fn => {
    const client = await pool.connect();
    try { await client.query(`SET search_path TO "${schema}"`); return await fn(client); }
    finally { client.release(); }
  };
  try {
    const migration = (await loadPostgresSchemaMigrations()).find(item => item.id === "202609200001_mcp_authorization");
    await withClient(client => client.query(migration.sql));
    const deps = { query: (sql, params) => withClient(client => client.query(sql, params)), withClient };
    const store = createPostgresMcpAuthorizationStore(deps);
    const record = { kind: "code", key: "code-hash", data: { username: "alice" }, expiresAt: Date.now() + 60000 };
    await store.put(record);
    const restarted = createPostgresMcpAuthorizationStore(deps);
    assert.equal((await restarted.get("code", "code-hash")).username, "alice");
    const replacements = [{ ...record, kind: "access", key: "access-hash" }];
    const winners = await Promise.all([store.consume("code", "code-hash", replacements), restarted.consume("code", "code-hash", replacements)]);
    assert.equal(winners.filter(Boolean).length, 1);
    assert.equal(await store.get("code", "code-hash"), null);
    assert.equal((await store.get("access", "access-hash")).username, "alice");
    await store.put({ ...record, kind: "grant", key: "grant-hash" });
    await store.revokeUser("alice");
    assert.equal(await store.get("grant", "grant-hash"), null);
    await store.put({ ...record, key: "expired", expiresAt: Date.now() - 10000 });
    assert.equal(await store.get("code", "expired"), null);
  } finally {
    await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await pool.end();
  }
});
