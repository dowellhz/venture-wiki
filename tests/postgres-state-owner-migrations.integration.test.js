"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const databaseRequired = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("state owner migrations import legacy payloads without replacing owner data", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(databaseUrl, "PostgreSQL test URL is required");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  const schema = `state_owner_migration_${process.pid}_${Date.now()}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    const migrations = await loadPostgresSchemaMigrations();
    const lintIndex = migrations.findIndex((item) => item.id === "202610060006_lint_state");
    assert.ok(lintIndex > 0);
    for (const migration of migrations.slice(0, lintIndex)) await client.query(migration.sql);

    await seedLegacyState(client);
    await client.query(migrations[lintIndex].sql);
    await seedExistingOwners(client);
    for (const migration of migrations.slice(lintIndex + 1)) await client.query(migration.sql);
    for (const migration of migrations.slice(lintIndex)) await client.query(migration.sql);

    const lint = (await client.query(
      "SELECT lint_config, lint_health FROM wiki_lint_state WHERE state_key = 'default'"
    )).rows[0];
    assert.deepEqual(lint.lint_config, { mode: "trust-ai" });
    assert.deepEqual(lint.lint_health, { score: 94 });
    assert.deepEqual(await ids(client, "wiki_lint_findings"), ["finding_legacy"]);
    assert.deepEqual(await ids(client, "wiki_lint_executions"), ["execution_legacy"]);
    assert.deepEqual(await ids(client, "wiki_lint_runs"), ["run_legacy"]);

    const personRun = (await client.query(
      "SELECT reason FROM wiki_person_duplicate_review_runs WHERE run_id = 'person_run_legacy'"
    )).rows[0];
    assert.equal(personRun.reason, "owner-data");
    const personItems = (await client.query(`
      SELECT pair_key, status, resolution_action, left_person
      FROM wiki_person_duplicate_review_items
      ORDER BY pair_key
    `)).rows;
    assert.deepEqual(personItems.map((row) => row.pair_key), ["person_a::person_b", "person_c::person_d"]);
    assert.equal(personItems[0].left_person.title, "Owner Left");
    assert.equal(personItems[1].status, "resolved");
    assert.equal(personItems[1].resolution_action, "keep_separate");

    const radarConfig = (await client.query(
      "SELECT value FROM wiki_us_company_config WHERE key = 'radar'"
    )).rows[0].value;
    assert.deepEqual(radarConfig, { source: "owner" });
    const candidates = (await client.query(`
      SELECT id, data FROM wiki_us_company_radar_candidates ORDER BY id
    `)).rows;
    assert.deepEqual(candidates.map((row) => row.id), ["candidate_imported", "candidate_owner"]);
    assert.equal(candidates[1].data.nameEn, "Owner Candidate");
    assert.deepEqual(await ids(client, "wiki_us_company_radar_runs"), ["us_run_legacy"]);

    const legacyCount = await client.query(`
      SELECT COUNT(*)::int AS total FROM wiki_app_state
      WHERE key = ANY($1::text[])
    `, [[
      "lintConfig", "lintHealth", "lintFindings", "lintExecutions", "lintRuns",
      "personDuplicateJudgeWorker", "usCompanyRadar"
    ]]);
    assert.equal(legacyCount.rows[0].total, 7);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});

async function seedLegacyState(client) {
  const values = {
    lintConfig: { mode: "trust-ai" },
    lintHealth: { score: 94 },
    lintFindings: [{ id: "finding_legacy", status: "open", targetId: "entry_1" }],
    lintExecutions: [{ id: "execution_legacy", status: "completed", targetId: "entry_1" }],
    lintRuns: [{ id: "run_legacy", status: "completed" }],
    personDuplicateJudgeWorker: {
      runId: "person_run_legacy",
      lastRunAt: "2026-10-05T00:00:00.000Z",
      reviewQueue: [{
        pairKey: "person_a::person_b",
        left: { id: "person_a", title: "Legacy Left" },
        right: { id: "person_b", title: "Legacy Right" }
      }],
      resolvedReviews: [{
        pairKey: "person_c::person_d",
        leftId: "person_c", rightId: "person_d",
        action: "keep_separate", actor: "admin",
        resolvedAt: "2026-10-05T01:00:00.000Z"
      }]
    },
    usCompanyRadar: {
      config: { enabled: "1" },
      candidates: [
        { id: "candidate_owner", nameEn: "Legacy Candidate" },
        { id: "candidate_imported", nameEn: "Imported Candidate" }
      ],
      runs: [{ id: "us_run_legacy", status: "completed" }]
    }
  };
  for (const [key, value] of Object.entries(values)) {
    await client.query(
      "INSERT INTO wiki_app_state (key, value) VALUES ($1, $2::jsonb)",
      [key, JSON.stringify(value)]
    );
  }
}

async function seedExistingOwners(client) {
  await client.query(`
    INSERT INTO wiki_person_duplicate_review_runs
      (run_id, reason, candidate_pairs, finished_at)
    VALUES ('person_run_legacy', 'owner-data', 1, '2026-10-05T00:00:00Z')
  `);
  await client.query(`
    INSERT INTO wiki_person_duplicate_review_items
      (pair_key, left_person, right_person, status, last_run_id)
    VALUES (
      'person_a::person_b',
      '{"id":"person_a","title":"Owner Left"}'::jsonb,
      '{"id":"person_b","title":"Owner Right"}'::jsonb,
      'pending',
      'person_run_legacy'
    )
  `);
  await client.query(`
    INSERT INTO wiki_us_company_config (key, value)
    VALUES ('radar', '{"source":"owner"}'::jsonb)
  `);
  await client.query(`
    INSERT INTO wiki_us_company_radar_candidates (id, data)
    VALUES ('candidate_owner', '{"id":"candidate_owner","nameEn":"Owner Candidate"}'::jsonb)
  `);
}

async function ids(client, table) {
  return (await client.query(`SELECT id FROM ${table} ORDER BY id`))
    .rows.map((row) => row.id);
}
