const { verifyPublicationProcessRecovery } = require("./publication-recovery-process.cjs");
const { verifyIngestReceiptRetention } = require("./ingest-publication-retention-checks.cjs");
const { verifyPublicationReceipts } = require("./publication-receipt-checks.cjs");
const { verifyRelationProcessRecovery } = require("./relation-recovery-process.cjs");
const { verifyRelationModelBudget } = require("./relation-model-budget-checks.cjs");
const { verifyRelationProjectionLease } = require("./relation-projection-lease-checks.cjs");
const { verifyRelationProjectionExecution } = require("./relation-projection-execution-checks.cjs");
const { verifyRemediationReconciliation } = require("./remediation-reconciliation-checks.cjs");
const { verifyLintCoordinationDispatch } = require("./lint-coordination-dispatch-checks.cjs");
"use strict";
const { verifyRemediationDispatch } = require("./remediation-dispatch-checks.cjs");
const { verifyLintSnapshots } = require("./lint-snapshot-checks.cjs");

// Explicit disposable Unix socket only; never reads application database configuration.
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertDraftWithClient, createPostgresDraftStore } = require("../../storage/postgres/postgres-draft-record-access.js");
const { upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { verifyPublicationLinks } = require("./radar-publication-link-checks.cjs");
const { verifyCompanyClassificationHistory } = require("./company-classification-history-checks.cjs");
const { verifyCompanyClassificationRetry, verifyCompanyClassificationQueue, verifyCompanyClassificationRetention } = require("./company-classification-retry-checks.cjs");
const { verifyCompanyClassificationFence } = require("./company-classification-fence-checks.cjs");
const { verifyDraftApprovalLease } = require("./radar-draft-approval-lease-checks.cjs");
const { verifySemanticFactAudit } = require("./fact-audit-semantic-checks.cjs");
const { verifyFactAuditPersistence } = require("./fact-audit-persistence-checks.cjs");
const { verifyLintRepairWrites } = require("./lint-repair-write-checks.cjs");
const { verifyFactAuditQueue } = require("./fact-audit-queue-checks.cjs");
const { verifyRemediationTargetMigration } = require("./remediation-target-migration-checks.cjs");
const { verifyRemediationQueue } = require("./remediation-queue-checks.cjs");
const { verifyRemediationResults } = require("./remediation-result-checks.cjs");
const { verifyRemediationExecution } = require("./remediation-execution-checks.cjs");
const [socket, port] = process.argv.slice(2);
if (socket !== "/tmp" || !/^\d+$/.test(port || "")) throw new Error("Supply disposable /tmp socket and port explicitly");
const schema = `radar_fence_check_${Date.now()}`;
const pool = new Pool({ host: socket, port: Number(port), database: "postgres", application_name: schema, options: `-c search_path=${schema},public` });
const query = pool.query.bind(pool);
const withClient = async fn => {
  const client = await pool.connect();
  try { return await fn(client); } finally { client.release(); }
};
const options = { stableHash: value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"), dateOrNull: () => null };
const store = createPostgresEntryCommitStore({
  withClient, ...options, upsertSourceWithClient,
  upsertDraftWithClient: (client, draft) => upsertDraftWithClient(client, draft, options),
  prepareEntryForStorage: async entry => ({ entry }),
  upsertEntryWithClient: async (client, entry) => {
    await client.query("INSERT INTO wiki_entries (id, data) VALUES ($1, $2::jsonb)", [entry.id, JSON.stringify(entry)]);
  }
});
const drafts = createPostgresDraftStore({ query });
const lease = { jobId: "job", leaseId: "old" };
const draft = { id: "draft", title: "公司", type: "公司", qualityProfile: "financing_radar", content: "saved body", sourceIds: ["source"] };
const source = { id: "source", title: "evidence", content: "original evidence" };
async function run() {
  await query(`CREATE SCHEMA ${schema}`);
  try {
    for (const file of ["sql/postgres-wiki-core.sql", "sql/migrations/202609290002_entry_publication_receipts.sql", "sql/migrations/202609300002_entry_delete_identity_tombstones.sql", "sql/migrations/202607230001_wiki_job_leases.sql", "sql/migrations/202608010001_financing_radar_candidate_work_items.sql", "sql/migrations/202608040001_company_entry_revision.sql", "sql/migrations/202608120002_pipeline_stage_checkpoints.sql", "sql/migrations/202608180001_pipeline_checkpoint_leases.sql", "sql/migrations/202609290001_relation_projection_leases.sql"]) {
      await query(await readFile(path.resolve(__dirname, "../..", file), "utf8"));
    }
    await query("INSERT INTO wiki_jobs (id, status, lease_id, lease_expires_at) VALUES ('job', 'running', 'old', now()+interval '5 minutes')");
    assert.equal((await store.commitIngestResultState({ draft, source, executionLease: lease })).ok, true);
    await query("UPDATE wiki_jobs SET lease_id='new' WHERE id='job'");
    const denied = await store.commitApprovedDraftState({ draftId: draft.id, entry: { id: "entry" }, executionLease: lease });
    assert.equal(denied.code, "JOB_EXECUTION_LEASE_LOST");
    assert.equal((await drafts.readDraftById(draft.id)).content, "saved body");
    assert.equal((await query("SELECT count(*)::int AS n FROM wiki_entries")).rows[0].n, 0);
    writeStdout("PASS saved body survives takeover; stale publication rejected without entry write");

    const lateInput = { draft: { ...draft, content: "late body", sourceIds: [source.id, "support"] }, source: { ...source, content: "late evidence" },
      sources: [{ id: "support", content: "support evidence" }], executionLease: lease };
    const late = await store.commitIngestResultState(lateInput);
    assert.equal(late.code, "JOB_EXECUTION_LEASE_LOST");
    assert.notEqual(late.retainedDraftId, draft.id);
    const savedLate = await drafts.readDraftById(late.retainedDraftId);
    assert.equal(savedLate.content, "late body");
    assert.equal(savedLate.executionRetention.status, "superseded");
    assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id=$1", [savedLate.sourceIds[0]])).rows[0].data.content, "late evidence");
    assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id=$1", [savedLate.sourceIds[1]])).rows[0].data.content, "support evidence");
    assert.equal((await drafts.readDraftById(draft.id)).content, "saved body");
    assert.equal((await store.commitIngestResultState(lateInput)).retainedDraftId, late.retainedDraftId);
    assert.equal((await drafts.readLatestCompanyDraftByTitle(draft.title, draft.qualityProfile)).id, draft.id);
    assert.deepEqual((await drafts.readFinancingRadarDrafts()).map(item => item.id), [draft.id]);
    writeStdout("PASS late body and evidence isolated, idempotent and excluded from automatic recovery");

    await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id='job'");
    const blocker = await pool.connect();
    let pending;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM wiki_jobs WHERE id='job' FOR UPDATE");
      pending = store.commitApprovedDraftState({ draftId: draft.id, entry: { id: "blocked" }, executionLease: { ...lease, leaseId: "new" } });
      let observed = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%execution_owner%'", [schema]);
        if (waiting.rows.length) { observed = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(observed, true, "publication must actually wait on the job row lock");
      await blocker.query("SELECT pg_sleep(2.1)");
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    assert.equal((await pending).code, "JOB_EXECUTION_LEASE_LOST");
    assert.equal((await drafts.readDraftById(draft.id)).content, "saved body");
    writeStdout("PASS lease expiring during observed row-lock wait cannot publish");

    await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id='job'");
    const draftBlocker = await pool.connect();
    try {
      await draftBlocker.query("BEGIN");
      await draftBlocker.query("SELECT id FROM wiki_drafts WHERE id=$1 FOR UPDATE", [draft.id]);
      pending = store.commitApprovedDraftState({
        draftId: draft.id, entry: { id: "expired-after-initial-check" },
        executionLease: { ...lease, leaseId: "new" },
        publicationEffects: { version: 1, event: { actor: "test" }, effects: [] }
      });
      let observed = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'DELETE FROM wiki_drafts%'", [schema]);
        if (waiting.rows.length) { observed = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(observed, true, "publication must pass initial ownership check and block on draft deletion");
      await draftBlocker.query("SELECT pg_sleep(2.1)");
    } finally {
      await draftBlocker.query("ROLLBACK");
      draftBlocker.release();
    }
    assert.equal((await pending).code, "JOB_EXECUTION_LEASE_LOST");
    assert.equal((await drafts.readDraftById(draft.id)).content, "saved body");
    assert.equal((await query("SELECT count(*)::int AS n FROM wiki_entries")).rows[0].n, 0);
    assert.equal((await query("SELECT count(*)::int AS n FROM wiki_jobs WHERE job_type='entry-publication-effects'")).rows[0].n, 0);
    writeStdout("PASS expiry after initial ownership check rolls back entry, draft deletion and publication outbox");

    await query("UPDATE wiki_jobs SET lease_expires_at=now()-interval '1 second' WHERE id='job'");
    assert.equal((await store.commitApprovedDraftState({ draftId: draft.id, entry: { id: "expired" }, executionLease: { ...lease, leaseId: "new" } })).code, "JOB_EXECUTION_LEASE_LOST");
    await query("UPDATE wiki_jobs SET lease_expires_at=now()+interval '5 minutes' WHERE id='job'");
    const publication = { draftId: draft.id, entry: { id: "entry" }, executionLease: { ...lease, leaseId: "new" },
      publicationEffects: { version: 1, event: { actor: "test" }, effects: [] } };
    await query(`CREATE FUNCTION reject_publication_job() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.job_type='entry-publication-effects' THEN RAISE EXCEPTION 'injected publication queue failure'; END IF; RETURN NEW; END $$`);
    await query("CREATE TRIGGER reject_publication_job BEFORE INSERT ON wiki_jobs FOR EACH ROW EXECUTE FUNCTION reject_publication_job()");
    assert.equal((await store.commitApprovedDraftState(publication)).ok, false);
    assert.equal((await drafts.readDraftById(draft.id)).content, "saved body");
    assert.equal((await query("SELECT count(*)::int AS n FROM wiki_entries")).rows[0].n, 0);
    assert.equal((await query("SELECT count(*)::int AS n FROM wiki_entry_versions")).rows[0].n, 0);
    await query("DROP TRIGGER reject_publication_job ON wiki_jobs");
    const published = await store.commitApprovedDraftState(publication);
    assert.equal(published.ok, true);
    assert.equal(published.publicationVersion.versionNo, 1);
    const versionRow = (await query("SELECT id, snapshot FROM wiki_entry_versions WHERE entry_id='entry'")).rows;
    assert.equal(versionRow.length, 1);
    assert.equal(versionRow[0].id, published.publicationVersion.id);
    assert.equal((await query("SELECT data FROM wiki_entries WHERE id='entry'")).rows[0].data.currentVersionId, versionRow[0].id);
    const effectJob = (await query("SELECT payload, status FROM wiki_jobs WHERE id=$1", [published.publicationJobId])).rows[0];
    assert.equal(effectJob.status, "queued");
    assert.equal(effectJob.payload.entryId, "entry");
    assert.equal(await drafts.readDraftById(draft.id), null);
    assert.equal((await drafts.readDraftById(late.retainedDraftId)).content, "late body");
    writeStdout("PASS expired owner rejected; current owner publishes while retained output survives");
    writeStdout("PASS publication and durable effects job commit together; queue failure rolls back publication");
    await verifyIngestReceiptRetention({ query, withClient, options });
    writeStdout("PASS ingest retention reuses committed receipts without recreating drafts or overwriting sources");
    await verifyPublicationReceipts({ query, withClient, options });
    writeStdout("PASS publication receipts prevent duplicate versions, preserve later edits and survive job/entry deletion");
    await verifyRelationProjectionExecution({ query, withClient });
    await verifyRelationProjectionLease({ query, withClient });
    await verifyPublicationProcessRecovery({ query, withClient, target: { host: socket, port: Number(port) }, schema });
    writeStdout("PASS real ingest runtime resumes analysis, search, targeted analysis and publication across seven SIGKILL barriers including source identity and raw model response with original exhausted budget");
    await verifyRelationProcessRecovery({ query, withClient, target: { host: socket, port: Number(port) }, schema });
    writeStdout("PASS radar and ordinary relation workers survive two SIGKILL exits, reuse one paid result and keep a single candidate");
    await verifyRelationModelBudget({ query, withClient });
    writeStdout("PASS relation model reuses saved results after write failure, charges original ledger once and rolls back ledger/checkpoint writes on lease loss");
    writeStdout("PASS relation expired execution cannot renew or write results; takeover is bounded and expiry during lock waits or writes rolls back");
    writeStdout("PASS relation reconciliation preserves running/backoff/terminal tasks, claims use DB time and stale terminal writes are rejected");
    await verifyPublicationLinks({ query, withClient, options });
    await verifyDraftApprovalLease({ query, withClient, options });
    await verifyCompanyClassificationFence({ query, withClient });
    await verifyFactAuditPersistence({ query, withClient });
    await verifySemanticFactAudit({ query, withClient });
    writeStdout("PASS semantic finding audit rejects changed findings, rolls back post-write lease loss, replays checkpoints and deduplicates its own updates");
    await verifyLintCoordinationDispatch({ query, withClient });
    await verifyFactAuditQueue({ query, withClient });
    await verifyRemediationQueue({ query, withClient });
    await verifyRemediationTargetMigration({ query, withClient });
    writeStdout("PASS CEO target migration preserves original attempts, deadline and artifacts; retirement failure rolls back and concurrent requests deduplicate");
    await verifyRemediationDispatch({ query, withClient });
    await verifyRemediationResults({ query, withClient, options });
    await verifyRemediationExecution({ query, withClient });
    await verifyLintSnapshots({ query, withClient });
    writeStdout("PASS remediation rejects tampered and superseded chains, enforces not-before, avoids inverted locks and rolls back budget writes past deadline");
    writeStdout("PASS remediation atomically saves body and finding, rolls back post-write expiry, resumes committed results and deduplicates post-write inputs");
    writeStdout("PASS remediation queue deduplicates, freezes retry limits, restores repair artifacts and rejects missing history; marker failures roll back jobs");
    await verifyLintRepairWrites({ query, withClient, options });
    writeStdout("PASS lint repair concurrent expected-version writes accept one result and never recreate deleted entries");
    writeStdout("PASS fact audit concurrent queue deduplicates, preserves retry limits and checkpoint, rejects missing history and protects live recovery retention");
    writeStdout("PASS fact audit rejects changed sources, rolls back post-write lease/deadline expiry and preserves immutable completed results");
    await verifyCompanyClassificationRetry({ query, withClient });
    await verifyCompanyClassificationQueue({ query, withClient });
    await verifyCompanyClassificationHistory({ query, withClient });
    writeStdout("PASS classification history adoption rejects changed previews, is idempotent and preserves jobs and artifacts");
    await verifyCompanyClassificationRetention({ query, withClient });
    writeStdout("PASS classification recovery retention protects active/recent chains and skips concurrent queue writes");
    writeStdout("PASS classification continuation preserves artifacts, terminal children and rolls back on ownership loss");
    writeStdout("PASS classification rejects stale input, rolls back post-write expiry and never recreates deleted entries");
    writeStdout("PASS publication links candidates atomically before reconciliation; deletion rejects active job then suppresses completed candidate");
    await verifyRemediationReconciliation({ query, withClient });
    writeStdout("PASS repair reconciliation obeys its switch, pages open published radar findings and resumes with original task identity");
  } finally {
    await query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  }
}
run().catch(error => { writeStderr(error.stack); process.exitCode = 1; });
