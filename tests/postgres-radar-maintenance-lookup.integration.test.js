"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPostgresSchemaMigrations } = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");
const { createPostgresRemediationTargetStore } = require("../storage/postgres/quality/postgres-remediation-target-store.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const databaseRequired = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("radar lookup migration preserves keyset results and indexes large evidence bindings", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(databaseUrl, "Isolated PostgreSQL test URL is required");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  const schema = `radar_lookup_test_${process.pid}_${Date.now()}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE wiki_financing_radar_candidates (candidate_key text PRIMARY KEY, workflow_outcome text, data jsonb);
      CREATE TABLE wiki_entries (id text PRIMARY KEY, data jsonb);
      CREATE TABLE wiki_lint_findings (id text PRIMARY KEY, status text, target_type text, target_id text, data jsonb);
      INSERT INTO wiki_entries VALUES ('entry', '{"type":"公司","status":"已发布"}');
      INSERT INTO wiki_financing_radar_candidates
        SELECT 'c' || n, 'published', jsonb_build_object('autoIngestEntryId', CASE WHEN n<=2 THEN 'entry' ELSE 'other' || n END,
          'sourceText', (SELECT string_agg(md5(i::text), '') FROM generate_series(1,1000) i))
        FROM generate_series(1,300) n;
      INSERT INTO wiki_lint_findings VALUES
        ('a','open','entry','entry','{"id":"a","status":"open","targetType":"entry","targetId":"entry"}'),
        ('b','resolved','entry','entry','{"id":"b","status":"resolved","targetType":"entry","targetId":"entry"}'),
        ('c','open','entry','entry','{"id":"c","status":"open","targetType":"entry","targetId":"entry"}'),
        ('d','open','entry','entry','{"id":"d","status":"open","targetType":"entry","targetId":"different"}');
    `);
    const queries = [];
    const store = createPostgresRemediationTargetStore({ query: (sql, params) => {
      queries.push({ sql, params }); return client.query(sql, params);
    } });
    assert.deepEqual(await store.readRemediationTargets({ limit: 1 }), ["a"]);
    assert.deepEqual(await store.readRemediationTargets({ afterFindingId: "a", limit: 10 }), ["c"]);
    const migration = (await loadPostgresSchemaMigrations()).find(item => item.id === "202611180001_radar_maintenance_lookup_indexes");
    await client.query(migration.sql);
    await client.query(migration.sql);
    assert.deepEqual(await store.readRemediationTargets({ limit: 10 }), ["a", "c"]);
    assert.equal((await client.query("SELECT count(*)::int AS count FROM wiki_financing_radar_candidates")).rows[0].count, 300);
    await client.query("SET enable_seqscan=off");
    const query = queries[0];
    const plan = (await client.query(`EXPLAIN (FORMAT JSON) ${query.sql}`, query.params)).rows[0];
    assert.match(JSON.stringify(plan), /wiki_financing_radar_candidate_entry_idx/);
    assert.match(JSON.stringify(plan), /wiki_lint_findings_target_page_idx/);
  } finally {
    await client.query("SET enable_seqscan=on");
    await client.query("RESET search_path");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});
