"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");
const { createPostgresPipelineCheckpointStore } = require("../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");

const { createPostgresUsCompanyRecordStore } = require("../storage/postgres/us-company/postgres-us-company-record-store.js");
const { findUsCandidateExistingCompanyMatches } = require("../us-company/existing-company-match-service.js");
const { lockIndexBudgetTarget } = require("../storage/postgres/indexing/postgres-index-budget-execution-guard.js");

const { resolveIndexBudgetIdentity } = require("../ingest/material/index-model-budget-identity.js");
const { withTransaction } = require("../shared/unit-of-work.js");
const connectionString = process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL;
const required = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

const options = { skip: !connectionString && !required };

async function withRadarDatabase(run) {
  assert.ok(connectionString, "Isolated PostgreSQL test URL required");
  const { Client } = require("pg");
  const writer = new Client({ connectionString });
  const heartbeat = new Client({ connectionString });
  const schema = `radar_fence_${process.pid}_${Date.now()}`;
  await writer.connect();
  try {
    await heartbeat.connect();
    await writer.query(`CREATE SCHEMA "${schema}"`);
    for (const client of [writer, heartbeat]) {
      await client.query(`SET search_path TO "${schema}"`);
      await client.query("SET lock_timeout = '1s'");
    }
    for (const file of ["postgres-us-company.sql", "migrations/202608120001_us_company_candidate_revision.sql",
      "migrations/202608120002_pipeline_stage_checkpoints.sql", "migrations/202608180001_pipeline_checkpoint_leases.sql"]) {
      await writer.query(await readFile(path.join(__dirname, "../sql", file), "utf8"));
    }
    await run(writer, heartbeat);
  } finally {
    await heartbeat.end();
    try { await writer.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { await writer.end(); }
  }
}

test("US radar heartbeat can commit during writes and an expired owner rolls back the whole snapshot", options,
  () => withRadarDatabase(async (writer, heartbeat) => {
    const lease = { taskId: "usRadarCoordination:scan", leaseId: "owner" };
    const checks = createPostgresPipelineCheckpointStore({ query: heartbeat.query.bind(heartbeat) });
    assert.ok(await checks.claimPipelineCheckpoint(lease.taskId, {}, lease));
    let afterWrite;
    const query = async (sql, args) => {
      const result = await writer.query(sql, args);
      if (sql.includes("INSERT INTO wiki_us_company_radar_candidates")) await afterWrite?.();
      return result;
    };
    const store = createPostgresUsCompanyRadarStore({ query, dateOrNull: date => date || null,
      withClient: run => run({ query }) });
    const old = { id: "old", status: "running", leaseTaskId: lease.taskId };
    const done = { ...old, id: "done", status: "succeeded" };
    const other = { ...old, id: "other", leaseTaskId: "other" };
    const initial = { id: "a", status: "active", updatedAt: "2026-12-01T00:00:00Z" };
    await store.writeUsCompanyRadarState({ candidates: [initial], runs: [old, done, other] });
    const meta = await store.readUsCompanyRadarState({ metadataOnly: true, includeTotals: true });
    assert.deepEqual(meta.candidates, []);
    assert.equal(meta.candidateTotals.stored, 1);
    await store.writeUsCompanyRadarState({ ...meta, coordinationLease: lease, runs: [{ ...old, id: "new" }, ...meta.runs] });
    const state = await store.readUsCompanyRadarState({ trackChanges: true });
    assert.equal(state.runs.find(row => row.id === old.id).status, "failed");
    assert.equal(state.runs.find(row => row.id === done.id).status, "succeeded");
    assert.equal(state.runs.find(row => row.id === other.id).status, "running");
    let renewals = 0;
    afterWrite = async () => {
      assert.equal((await checks.renewPipelineCheckpoint(lease.taskId, lease)).ok, true);
      renewals++;
    };
    const next = { ...state, coordinationLease: lease, candidates: [{ ...initial, id: "b" }, initial] };
    await store.writeUsCompanyRadarState(next);
    assert.equal(renewals, 1);
    assert.deepEqual((await store.readUsCompanyRadarState()).candidates.map(row => row.id), ["b", "a"]);
    afterWrite = async () => {
      // Expire after BEGIN but before the final comparison, when now() still indicates a valid lease.
      await heartbeat.query("UPDATE wiki_pipeline_stage_checkpoints SET lease_expires_at=clock_timestamp()");
    };
    const stale = { ...next, config: { enabled: "stale" }, candidates: [...next.candidates, { ...initial, id: "c" }] };
    await assert.rejects(store.writeUsCompanyRadarState(stale), { code: "conflict" });
    assert.equal((await checks.renewPipelineCheckpoint(lease.taskId, lease)).ok, false);
    assert.equal(await store.readUsCompanyRadarCandidate("c"), null);
    assert.notEqual((await store.readUsCompanyRadarState()).config.enabled, "stale");
    const successor = { ...lease, leaseId: "successor" };
    assert.ok(await checks.claimPipelineCheckpoint(lease.taskId, {}, successor));
    afterWrite = null;
    await store.writeUsCompanyRadarState({ ...stale, coordinationLease: successor });
    assert.equal((await store.readUsCompanyRadarCandidate("c")).id, "c");
  }));

test("US company matching projection drops large evidence but preserves match identity, scores and ordering", options,
  () => withRadarDatabase(async writer => {
    const data = {
      nameEn: "Example", companyAliases: ["Example Labs"], englishAliases: ["Labs"],
      sections: { 官网: "https://example.org", 技术: "omitted" },
      formattedSections: { 产品: "omitted" }, companyIntroData: { basicInfo: { aliases: ["Example Corp"] } },
      sourceMaterials: [{ url: "https://example.org/a", rawText: "omitted" }],
      sources: [{ sourceUrl: "https://example.org/b", body: "omitted" }],
      sourceExcerpts: [{ url: "https://example.org/c", quote: "omitted" }],
      sourceEvidence: [{ url: "https://example.org/d", quote: "omitted" }]
    };
    await writer.query(`INSERT INTO wiki_us_companies (id, title, data) VALUES
      ('a', 'Example', '{}'), ('b', 'Example', $1::jsonb), ('c', 'Other', '{}')`, [JSON.stringify(data)]);
    const store = createPostgresUsCompanyRecordStore({ query: writer.query.bind(writer) });
    const compact = await store.readUsCompanyRecords({ matchingOnly: true });
    const full = await store.readUsCompanyRecords();
    assert.doesNotMatch(JSON.stringify(compact), /omitted/);
    assert.deepEqual(compact.map(item => item.id), full.map(item => item.id));
    const candidate = { nameEn: "Example Labs", website: "example.org",
      sourceUrls: ["a", "b", "c", "d"].map(slug => `https://example.org/${slug}`) };
    const matches = findUsCandidateExistingCompanyMatches(candidate, compact);
    assert.equal(matches[0].matchedSourceUrls.length, 4);
    assert.deepEqual(matches, findUsCandidateExistingCompanyMatches(candidate, full));
  }));

test("material index ownership can resolve a delayed radar draft link and rejects a second distinct owner", options,
  () => withRadarDatabase(async writer => {
    await writer.query(`CREATE TABLE wiki_jobs (id text, lease_id text, status text, lease_expires_at timestamptz,
        job_type text, payload jsonb);
      CREATE TABLE wiki_financing_radar_candidates (candidate_key text PRIMARY KEY, data jsonb);
      CREATE TABLE wiki_entries (id text, data jsonb);
      CREATE TABLE wiki_drafts (id text, data jsonb);
      CREATE TABLE wiki_sources_core (id text, data jsonb);
      INSERT INTO wiki_jobs VALUES ('job','lease','running',now()+interval '1 minute',
        'material-vector-index','{"sourceId":"s"}');
      INSERT INTO wiki_sources_core VALUES ('s','{"id":"s","channel":"融资雷达"}');
      INSERT INTO wiki_drafts VALUES ('d','{"sourceIds":["s"]}');
      INSERT INTO wiki_entries VALUES ('e','{"sourceIds":["s"]}');`);
    const execution = { jobId: "job", leaseId: "lease" };
    let lookup;
    const read = () => withTransaction(writer, tx => lockIndexBudgetTarget({
      query: (sql, params) => {
        if (sql.includes("wiki_financing_radar_candidates")) lookup = { sql, params };
        return tx.query(sql, params);
      }
    }, execution));
    assert.equal(resolveIndexBudgetIdentity(await read(), execution).ok, false);
    await writer.query(`INSERT INTO wiki_financing_radar_candidates VALUES
      ('first','{"autoIngestDraftId":"d","autoIngestTaskId":"original"}')`);
    assert.equal(resolveIndexBudgetIdentity(await read(), execution).identity.taskId, "original");
    await writer.query(`UPDATE wiki_financing_radar_candidates
      SET data=data || '{"autoIngestEntryId":"e","sourceText":"retained"}'::jsonb WHERE candidate_key='first';
      CREATE TABLE wiki_lint_findings (id text PRIMARY KEY, status text, target_type text, target_id text);
      INSERT INTO wiki_financing_radar_candidates
        SELECT 'candidate-' || n, jsonb_build_object('autoIngestEntryId', 'entry-' || n, 'autoIngestDraftId', 'draft-' || n)
        FROM generate_series(1,1600) n;
      INSERT INTO wiki_entries SELECT 'entry-' || n, jsonb_build_object('sourceIds', ARRAY['src-' || n])
        FROM generate_series(1,2000) n;
      INSERT INTO wiki_drafts SELECT 'draft-' || n, jsonb_build_object('sourceIds', ARRAY['src-' || n])
        FROM generate_series(1,2000) n;`);
    for (const file of ["202607210001_source_reference_indexes", "202611180001_radar_maintenance_lookup_indexes",
      "202612240001_radar_draft_budget_lookup"]) {
      await writer.query(await readFile(path.join(__dirname, "../sql/migrations", file + ".sql"), "utf8"));
    }
    const both = await read();
    assert.equal(both.ok, true);
    assert.deepEqual(both.candidate.data, { autoIngestTaskId: "original" });
    await writer.query("ANALYZE wiki_entries; ANALYZE wiki_drafts");
    const plan = JSON.stringify((await writer.query("EXPLAIN (FORMAT JSON) " + lookup.sql, lookup.params)).rows);
    for (const index of ["wiki_financing_radar_candidate_entry_idx", "wiki_financing_radar_candidate_draft_idx",
      "wiki_entries_source_ids_gin_idx", "wiki_drafts_source_ids_gin_idx"]) assert.ok(plan.includes(index), index);
    await writer.query(`INSERT INTO wiki_financing_radar_candidates VALUES
      ('other','{"autoIngestEntryId":"e","autoIngestTaskId":"other"}')`);
    assert.equal((await read()).ok, false);
  }));

test("activity polling reads only indexed active candidates without evidence", options,
  () => withRadarDatabase(async client => {
    await client.query(`INSERT INTO wiki_us_company_radar_candidates (id, company_name, data)
      SELECT i::text, 'Example', jsonb_build_object('ingestStatus',
        CASE WHEN i=2 THEN 'running' WHEN i=3 THEN 'queued' ELSE 'done' END,
        'ingestJobId', i::text, 'evidence', repeat('x', 1024))
      FROM generate_series(1, 1000) i`);
    await client.query(await readFile(path.join(__dirname, "../sql/migrations/202612240002_us_radar_activity.sql"), "utf8"));
    const store = createPostgresUsCompanyRadarStore({
      query: async (sql, args) => {
        const plan = await client.query("EXPLAIN " + sql, args);
        assert.match(JSON.stringify(plan.rows), /wiki_us_company_radar_activity_idx/);
        return client.query(sql, args);
      }
    });
    const result = await store.readUsCompanyRadarStatusState({ activityOnly: true });
    assert.deepEqual(result.usCompanyRadar.candidates.map(c => c.id), ["2", "3"]);
    assert.equal(result.usCompanyRadar.candidates[0].data, undefined);
  }));
