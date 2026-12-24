"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createPostgresRadarStore } = require("../storage/postgres/postgres-radar-store.js");
const { createFinancingDraftExpirationService } = require("../radar-company/financing-draft-expiration-service.js");
const { createFinancingRadarCandidateWorkCoordinator } = require("../radar-company/financing-radar-candidate-work-coordinator.js");

const { createPostgresDraftStore } = require("../storage/postgres/postgres-draft-record-access.js");
const { stableHash } = require("../storage/postgres/postgres-wiki-utils.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const required = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("Postgres reconciles expired financing drafts under lease and measures candidate throughput", {
  skip: !databaseUrl && !required
}, async () => {
  assert.ok(databaseUrl, "Isolated PostgreSQL test URL is required");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  const schema = `financing_radar_expiration_test_${process.pid}_${Date.now()}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    for (const file of ["sql/postgres-wiki-core.sql", "sql/migrations/202607230001_wiki_job_leases.sql",
      "sql/migrations/202608010001_financing_radar_candidate_work_items.sql"]) {
      await client.query(await readFile(path.join(__dirname, "..", file), "utf8"));
    }

    const reason = "draft-review-retention-expired";
    const recent = new Date(Date.now() - 3600000).toISOString();
    const draft = { id: "draft", type: "公司", lifecycleStatus: "已归档", archiveReason: reason, companyIntro: "retained" };
    await client.query("INSERT INTO wiki_drafts (id,draft_type,status,data) VALUES ('draft','公司','已归档',$1::jsonb)", [JSON.stringify(draft)]);
    const openDraft = { id: "newly-expired-draft", type: "公司", qualityProfile: "financing_radar",
      status: "blocked", createdAt: "2020-01-01T00:00:00.000Z", companyIntro: "retained draft text" };
    await client.query(`INSERT INTO wiki_drafts (id,draft_type,status,created_at,content_hash,data)
      VALUES ($1,'公司','blocked',$2,$3,$4::jsonb)`,
    [openDraft.id, openDraft.createdAt, stableHash(openDraft), JSON.stringify(openDraft)]);
    await client.query("INSERT INTO wiki_entries (id,entry_type,status) VALUES ('entry','公司','已发布')");
    await client.query("INSERT INTO wiki_jobs (id,status) VALUES ('active-job','running'),('finished-job','failed')");
    const fixtures = [
      ["old-failure", "failed", "terminal_failed", { autoIngestJobId: "finished-job" }],
      ["waiting", "blocked", "evidence_pending", {}],
      ["newly-expired", "blocked", "draft_recoverable", { autoIngestDraftId: openDraft.id }],
      ["active", "blocked", "manual_review", { autoIngestJobId: "active-job" }],
      ["unknown-job", "blocked", "manual_review", { autoIngestJobId: "lost-job" }],
      ["published", "published", "published", { entryId: "entry", autoIngestAt: recent }],
      ["linked", "blocked", "manual_review", { entryId: "entry" }],
      ["own-entry", "blocked", "manual_review", { autoIngestEntryId: "entry" }],
      ["leased", "blocked", "manual_review", {}]
    ];
    for (const [id, outcome, stage, attrs] of fixtures) {
      const data = { id, autoIngestDraftId: "draft", discoveredAt: recent, workflow: { outcome, stage }, ...attrs };
      await client.query(`INSERT INTO wiki_financing_radar_candidates
        (candidate_key,workflow_outcome,workflow_stage,data,next_action,next_action_at)
        VALUES ($1,$2,$3,$4::jsonb,'await_new_evidence',now()+interval '1 day')`,
      [id, outcome, stage, JSON.stringify(data)]);
    }
    await client.query("UPDATE wiki_financing_radar_candidates SET lease_id='busy', lease_expires_at=now()+interval '1 minute' WHERE candidate_key='leased'");
    const query = client.query.bind(client);
    const withClient = action => action(client);
    const store = createPostgresRadarStore({ query, withClient });
    const drafts = createPostgresDraftStore({ query, withClient, stableHash, dateOrNull: value => value || null });
    const workCoordinator = createFinancingRadarCandidateWorkCoordinator({ store: { ...store, isEnabled: () => true } });
    const service = createFinancingDraftExpirationService({
      readFinancingRadarDrafts: drafts.readFinancingRadarDrafts,
      archiveDraftRecord: drafts.archiveDraftRecord,
      listExpiredDraftRadarCandidates: store.listExpiredDraftRadarCandidates,
      readDraftById: drafts.readDraftById,
      workCoordinator
    });
    const first = await service.archiveExpiredDrafts();
    assert.equal(first.archived, 1);
    assert.equal(first.candidatesArchived, 4);
    assert.equal((await drafts.readDraftById(openDraft.id)).companyIntro, openDraft.companyIntro);
    assert.equal((await service.archiveExpiredDrafts()).candidatesArchived, undefined);
    assert.deepEqual((await query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE workflow_outcome='archived' ORDER BY 1")).rows,
      [{ candidate_key: "linked" }, { candidate_key: "newly-expired" }, { candidate_key: "old-failure" }, { candidate_key: "waiting" }]);
    assert.deepEqual((await query("SELECT data FROM wiki_drafts WHERE id='draft'")).rows[0].data, draft);
    assert.equal((await query("SELECT data->>'entryId' AS entry_id FROM wiki_financing_radar_candidates WHERE candidate_key='linked'")).rows[0].entry_id, "entry");
    const { throughput } = await store.readFinancingRadarStatusMetrics();
    assert.equal(throughput.discovered7d, 9);
    assert.equal(throughput.published7d, 1);
    assert.equal(throughput.archived7d, 4);
  } finally {
    await client.query("RESET search_path");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});
