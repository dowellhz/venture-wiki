"use strict";

// Run against an explicitly provisioned disposable Unix-socket PostgreSQL instance:
// node scripts/verification/radar-job-recovery-postgres.cjs /tmp 55439
const assert = require("node:assert/strict");
const { verifyRunnableSelection } = require("./radar-runnable-selection-checks.cjs");
const { verifyNotificationSelection } = require("./radar-notification-selection-checks.cjs");
const { verifyHistoricalGrant } = require("./radar-historical-grant-checks.cjs");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Pool } = require("pg");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { writeAppStateValueWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { createPostgresEntryWriteStore } = require("../../storage/postgres/postgres-entry-write-store.js");
const { suppressRadarCandidatesForDeletedEntry } = require("../../radar-company/auto-ingest-suppression.js");
const { createPostgresRadarStore } = require("../../storage/postgres/postgres-radar-store.js");
const { createPostgresRadarJobRecoveryStore } = require("../../storage/postgres/radar/postgres-radar-job-recovery-store.js");
const { createPostgresRadarRecoveryAdminStore } = require("../../storage/postgres/radar/postgres-radar-recovery-admin-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createFinancingModelBudgetSessionService } = require("../../radar-company/financing-model-budget-session-service.js");
const { createFinancingModelBudgetInitializationService } = require("../../radar-company/financing-model-budget-initialization-service.js");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const { createFinancingModelBudgetIdentityService } = require("../../radar-company/financing-model-budget-identity-service.js");
const { buildSchedulingRecoveryPatch } = require("../../radar-company/financing-job-recovery-service.js");
const { verifyScanRecovery } = require("./radar-scan-recovery-checks.cjs");
const { verifyScanRetryWait } = require("./radar-scan-retry-wait-checks.cjs");
const { verifyJobFinalization } = require("./radar-job-finalization-checks.cjs");
const { verifyJobLeaseClocks } = require("./radar-job-lease-clock-checks.cjs");
const { verifyJobRenewal } = require("./radar-job-renewal-checks.cjs");
const { verifyScanCommitFences } = require("./radar-scan-commit-fence-checks.cjs");
const { verifyScanProjectionRetry } = require("./radar-scan-projection-retry-checks.cjs");
const { verifyScanArtifacts } = require("./radar-scan-artifact-checks.cjs");
const { verifyScanQueue } = require("./radar-scan-queue-checks.cjs");
const { verifyScanBudget } = require("./radar-scan-budget-checks.cjs");
const { verifyCandidateBudget } = require("./radar-candidate-budget-checks.cjs");
const { verifyCandidateNameWork } = require("./radar-candidate-name-work-checks.cjs");
const { verifyCandidateWorkFences } = require("./radar-candidate-work-fence-checks.cjs");
const { verifyLegacyMigration } = require("./radar-legacy-migration-checks.cjs");
const { verifyCheckpointIsolation } = require("./radar-checkpoint-isolation-checks.cjs");
const { verifyRadarRetention } = require("./radar-retention-checks.cjs");
const { verifyBudgetRetirement } = require("./radar-budget-retirement-checks.cjs");
const { verifyRadarHealthMetrics } = require("./radar-health-metrics-checks.cjs");

const [socket, portText, childSchema] = process.argv.slice(2);
if (!socket?.startsWith("/tmp") || !/^\d+$/.test(portText || "")) {
  throw new Error("Supply the disposable PostgreSQL Unix socket directory and port explicitly");
}
const schema = childSchema || `radar_recovery_check_${Date.now()}`;
if (!/^radar_recovery_check_\d+$/.test(schema)) throw new Error("Invalid isolated schema");
const pool = new Pool({ host: socket, port: Number(portText), database: "postgres", options: `-c search_path=${schema},public` });
const query = pool.query.bind(pool);
const withClient = async fn => {
  const client = await pool.connect();
  try { return await fn(client); } finally { client.release(); }
};
const jobs = createPostgresJobStore({ query, withClient, getPool: async () => pool, ensureSchema: async () => {} });
const recoveries = createPostgresRadarJobRecoveryStore({ query, withClient });
const recoveryAdmin = createPostgresRadarRecoveryAdminStore({ query });
const modelBudgets = createPostgresRadarModelBudgetStore({ withClient });
const now = new Date().toISOString();

async function seed(id) {
  const job = { id, type: "ingest-materials", status: "queued", version: 1, checkpoint: { draftId: `draft-${id}` } };
  const candidate = { id, autoIngestJobId: id, autoIngestStatus: "running", autoIngestAttempts: 1,
    autoIngestDraftId: `draft-${id}`, workflow: { stage: "ingest_queued", outcome: "pending" } };
  await query(`INSERT INTO wiki_jobs (id, job_type, status, version, data, checkpoint)
    VALUES ($1, 'ingest-materials', 'queued', 1, $2::jsonb, $3::jsonb)`, [id, JSON.stringify(job), JSON.stringify(job.checkpoint)]);
  await query(`INSERT INTO wiki_financing_radar_candidates (candidate_key, data, version)
    VALUES ($1, $2::jsonb, 1)`, [id, JSON.stringify(candidate)]);
}
async function cancel(id) {
  return jobs.cancelJobsByIds([id], { expectedStatuses: ["queued"], recoveryAction: "queue-stalled", message: "queue timeout" });
}
async function itemFor(id) {
  return (await recoveries.readRadarJobRecoveries()).find(item => item.recovery.jobId === id);
}
function patchFor(item) {
  return buildSchedulingRecoveryPatch(item.candidate, item.recovery, {}, Date.now()).patch;
}

async function run() {
  if (childSchema) {
    await cancel("restart");
    // Deliberately exit after COMMIT without running the recovery consumer or closing the pool.
    process.exit(0);
  }
  await query(`CREATE SCHEMA ${schema}`);
  try {
    for (const file of [
      "sql/postgres-wiki-core.sql",
      "sql/postgres-us-company.sql",
      "sql/migrations/202607230001_wiki_job_leases.sql",
      "sql/migrations/202608010001_financing_radar_candidate_work_items.sql",
      "sql/migrations/202608120002_pipeline_stage_checkpoints.sql",
      "sql/migrations/202608180001_pipeline_checkpoint_leases.sql",
      "sql/migrations/202609280001_radar_recovery_indexes.sql",
      "sql/migrations/202609300001_financing_notification_delivery_ownership.sql",
      "sql/migrations/202609300002_entry_delete_identity_tombstones.sql"
    ]) await query(await readFile(path.resolve(__dirname, "../..", file), "utf8"));

    await seed("restart");
    const child = spawnSync(process.execPath, [__filename, socket, portText, schema], { encoding: "utf8", timeout: 10000 });
    assert.equal(child.status, 0, child.stderr);
    const item = await itemFor("restart");
    assert.equal(item.recovery.checkpoint.draftId, "draft-restart");
    const results = await Promise.all([
      recoveries.commitRadarJobRecovery(item, patchFor(item)),
      recoveries.commitRadarJobRecovery(item, patchFor(item))
    ]);
    assert.equal(results.filter(result => result.applied).length, 1);
    const saved = (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key='restart'")).rows[0].data;
    assert.equal(saved.schedulingRecovery.attempts, 1);
    assert.equal(saved.autoIngestAttempts, 1);
    assert.equal(saved.autoIngestDraftId, "draft-restart");
    writeStdout("PASS commit then process exit, concurrent replay, preserved draft and content budget");

    await seed("rebound"); await cancel("rebound");
    const rebound = await itemFor("rebound");
    await query(`UPDATE wiki_financing_radar_candidates SET version=version+1,
      data=data || '{"autoIngestJobId":"new-job"}'::jsonb WHERE candidate_key='rebound'`);
    assert.equal((await recoveries.commitRadarJobRecovery(rebound, patchFor(rebound))).applied, false);
    assert.equal((await query("SELECT data->>'autoIngestJobId' AS id FROM wiki_financing_radar_candidates WHERE candidate_key='rebound'")).rows[0].id, "new-job");
    writeStdout("PASS superseded recovery cannot overwrite a new task binding");

    await seed("stale"); await cancel("stale");
    const stale = await itemFor("stale");
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"note":"new evidence"}'::jsonb WHERE candidate_key='stale'`);
    assert.equal((await recoveries.commitRadarJobRecovery(stale, patchFor(stale))).conflict, true);
    const fresh = await itemFor("stale");
    assert.equal((await recoveries.commitRadarJobRecovery(fresh, patchFor(fresh))).applied, true);
    writeStdout("PASS stale JSON rejected even when legacy writer did not increment version");

    await query(`CREATE FUNCTION reject_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.data->>'jobId' = 'rollback' THEN RAISE EXCEPTION 'injected intent failure'; END IF; RETURN NEW; END $$`);
    await query(`CREATE TRIGGER reject_recovery BEFORE INSERT ON wiki_pipeline_stage_checkpoints FOR EACH ROW EXECUTE FUNCTION reject_recovery()`);
    await seed("rollback");
    await assert.rejects(cancel("rollback"), /injected intent failure/);
    assert.equal((await query("SELECT status FROM wiki_jobs WHERE id='rollback'")).rows[0].status, "queued");
    writeStdout("PASS failed recovery intent rolls back cancellation");

    await seed("ack-rollback"); await cancel("ack-rollback");
    const ack = await itemFor("ack-rollback");
    await query(`CREATE FUNCTION reject_ack() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status='completed' AND NEW.data->>'jobId'='ack-rollback' THEN
        RAISE EXCEPTION 'injected acknowledgment failure'; END IF; RETURN NEW; END $$`);
    await query(`CREATE TRIGGER reject_ack BEFORE UPDATE ON wiki_pipeline_stage_checkpoints FOR EACH ROW EXECUTE FUNCTION reject_ack()`);
    await assert.rejects(recoveries.commitRadarJobRecovery(ack, patchFor(ack)), /injected acknowledgment failure/);
    assert.equal((await query("SELECT data->>'autoIngestJobId' AS id FROM wiki_financing_radar_candidates WHERE candidate_key='ack-rollback'")).rows[0].id, "ack-rollback");
    assert.ok(await itemFor("ack-rollback"));
    writeStdout("PASS failed acknowledgment rolls back candidate mutation and keeps pending intent");

    await seed("published"); await cancel("published");
    const published = await itemFor("published");
    await query(`UPDATE wiki_financing_radar_candidates SET data=data ||
      '{"autoIngestEntryId":"existing-entry","autoIngestStatus":"succeeded"}'::jsonb
      WHERE candidate_key='published'`);
    assert.equal((await recoveries.commitRadarJobRecovery(published, patchFor(published))).applied, false);
    assert.equal((await query("SELECT data->>'autoIngestStatus' AS status FROM wiki_financing_radar_candidates WHERE candidate_key='published'")).rows[0].status, "succeeded");
    writeStdout("PASS published outcome cannot be reverted by a late recovery");

    await seed("leased"); await cancel("leased");
    await query(`UPDATE wiki_financing_radar_candidates SET lease_id='owner', lease_expires_at=now()+interval '1 hour' WHERE candidate_key='leased'`);
    const leased = await itemFor("leased");
    assert.equal((await recoveries.commitRadarJobRecovery(leased, patchFor(leased))).conflict, true);
    assert.ok(await itemFor("leased"));
    writeStdout("PASS active candidate lease prevents recovery mutation");
    for (let attempt = 0; attempt < 8; attempt++) await recoveries.deferRadarJobRecovery(leased.recovery.taskId, "lease conflict");
    const waiting = (await query("SELECT status, data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [leased.recovery.taskId])).rows[0];
    assert.equal(waiting.status, "waiting");
    assert.equal(waiting.data.status, "waiting");
    assert.equal(waiting.data.attempts, 8);
    assert.equal(await itemFor("leased"), undefined);
    writeStdout("PASS exhausted recovery consumption budget waits without polling forever");
    const overview = await recoveryAdmin.readRadarRecoveryStatus();
    const visible = overview.records.find(record => record.taskId === leased.recovery.taskId);
    assert.equal(visible.status, "waiting");
    assert.equal(visible.totalAttempts, 8);
    const retryResults = await Promise.all([1, 2].map(() => recoveryAdmin.retryRadarJobRecovery({
      taskId: visible.taskId, expectedRevision: visible.revision, actor: "isolated-verification"
    })));
    assert.equal(retryResults.filter(result => result.ok).length, 1);
    const reopened = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [visible.taskId])).rows[0].data;
    assert.equal(reopened.totalAttempts, 8);
    assert.equal(reopened.attempts, 0);
    assert.equal(reopened.manualRetryCount, 1);
    assert.equal((await query("SELECT data->>'autoIngestAttempts' AS attempts FROM wiki_financing_radar_candidates WHERE candidate_key='leased'")).rows[0].attempts, "1");
    writeStdout("PASS visible waiting record and concurrent versioned retry preserve lifetime and content budgets");

    await seed("legacy");
    await query("UPDATE wiki_jobs SET status='cancelled' WHERE id='legacy'");
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestFailureCategory":"queue-stalled"}'::jsonb WHERE candidate_key='legacy'`);
    assert.equal((await recoveries.backfillRadarJobRecoveries()).backfilledJobs, 1);
    assert.ok(await itemFor("legacy"));
    assert.equal((await recoveries.backfillRadarJobRecoveries()).backfilledJobs, 0);
    await seed("unknown-cancellation");
    await query("UPDATE wiki_jobs SET status='cancelled' WHERE id='unknown-cancellation'");
    assert.equal((await recoveries.backfillRadarJobRecoveries()).backfilledJobs, 0);
    writeStdout("PASS historical backfill is idempotent and excludes unclassified cancellations");

    await seed("claimed");
    const owner = await pool.connect();
    await owner.query("BEGIN");
    const ownerPid = Number((await owner.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
    await owner.query("UPDATE wiki_jobs SET status='running', version=version+1 WHERE id='claimed'");
    const cancellation = cancel("claimed");
    let lockObserved = false;
    for (let count = 0; count < 100; count++) {
      const waiting = await query(`SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))`, [ownerPid]);
      if (waiting.rows.length) { lockObserved = true; break; }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await owner.query("COMMIT"); owner.release();
    assert.equal((await cancellation).changed, 0);
    assert.equal(lockObserved, true, "must observe actual row-lock contention");
    writeStdout("PASS concurrent claim wins and cancellation rechecks committed status");
    await seed("cas");
    const candidateStore = createPostgresRadarStore({ query, withClient, stableHash: () => "cas", writeAppStateValueWithClient });
    const readCas = async () => (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key='cas'")).rows[0].data;
    const snapshot = await readCas();
    const competing = await Promise.all([
      candidateStore.patchFinancingRadarCandidate(snapshot, { autoIngestJobId: "new-job" }),
      candidateStore.patchFinancingRadarCandidate(snapshot, { autoIngestAttempts: 2 })
    ]);
    assert.equal(competing.filter(Boolean).length, 1);
    assert.equal(await candidateStore.patchFinancingRadarCandidate(snapshot, { autoIngestJobId: "" }), null);
    let latest = await readCas();
    latest = await candidateStore.patchFinancingRadarCandidate(latest, { companyName: "renamed-company" });
    assert.equal(latest.storageKey, "cas");
    latest = await candidateStore.patchFinancingRadarCandidate(latest, { identityResolutionStatus: "verified" });
    assert.equal(latest.identityResolutionStatus, "verified");
    latest = await candidateStore.patchFinancingRadarCandidate(latest, { autoIngestTaskId: "stable-business-task" });
    assert.equal(latest.autoIngestTaskId, "stable-business-task");
    for (const autoIngestTaskId of ["replacement", "", null]) {
      assert.equal(await candidateStore.patchFinancingRadarCandidate(latest, { autoIngestTaskId }), null);
    }
    assert.equal(await candidateStore.patchFinancingRadarCandidate(latest, { sourceText: "new" }, query, ["autoIngestTaskId"]), null);
    latest = await candidateStore.patchFinancingRadarCandidate(latest, { autoIngestJobId: "next-attempt" });
    assert.equal(latest.autoIngestTaskId, "stable-business-task");
    writeStdout("PASS business task identity survives attempt changes and rejects clearing or replacement");
    latest = await candidateStore.patchFinancingRadarCandidate(latest, {
      entryId: "existing-entry", entryTitle: "Existing company"
    });
    assert.ok(latest);
    latest = await candidateStore.patchFinancingRadarCandidate(latest, { companyName: "linked-renamed-company" });
    assert.ok(latest);
    assert.equal(latest.entryId, "existing-entry");
    assert.equal(latest.companyName, "linked-renamed-company");
    writeStdout("PASS a pending candidate linked to an existing entry remains conditionally writable");
    const publishedCas = await candidateStore.patchFinancingRadarCandidate(latest, {
      autoIngestStatus: "succeeded", autoIngestEntryId: "published-entry", workflow: { stage: "published", outcome: "published" }
    });
    assert.ok(publishedCas);
    assert.equal(await candidateStore.patchFinancingRadarCandidate(publishedCas, {
      autoIngestStatus: "failed", autoIngestEntryId: "", workflow: { outcome: "failed" }
    }), null);
    assert.equal((await readCas()).autoIngestEntryId, "published-entry");
    assert.equal(await candidateStore.patchFinancingRadarCandidate(publishedCas, { autoIngestStatus: null }), null);
    assert.equal(await candidateStore.patchFinancingRadarCandidate(publishedCas, { workflow: { stage: "ready_for_ingest" } }), null);
    writeStdout("PASS candidate snapshot CAS admits one writer, rejects stale binding cleanup and preserves publication");
    writeStdout("PASS renamed candidate keeps the same storage key for subsequent guarded updates");
    await seed("scan-raced");
    await withClient(client => writeAppStateValueWithClient(client, "financingRadar", { autoIngestSuppressions: ["preserve"] }));
    await seed("incremental-scan"); await seed("rollback-scan");
    await query("UPDATE wiki_jobs SET job_type='financing-radar-scan', status='running', lease_id='scan-lease', lease_expires_at=clock_timestamp()+interval '1 hour' WHERE id IN ('incremental-scan', 'rollback-scan')");
    const scanLease = { jobId: "incremental-scan", leaseId: "scan-lease" };
    const scan = { id: "financing_radar_run:incremental-scan", status: "succeeded", at: now, startedAt: now };
    const scanResult = await candidateStore.writeFinancingRadarScan({ executionLease: scanLease,
      expectedCandidates: [latest],
      candidates: [{ ...latest, sourceText: "stale scan evidence" },
        { storageKey: "scan-new", companyName: "New" },
        { storageKey: "scan-raced", companyName: "Stale insert" }], run: scan, lookbackDays: 7
    });
    assert.equal(scanResult.conflicts, 2);
    assert.equal(scanResult.inserted, 1);
    assert.equal((await readCas()).autoIngestEntryId, "published-entry");
    assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key='scan-raced'")).rows[0].data.autoIngestJobId, "scan-raced");
    assert.equal((await query("SELECT COUNT(*)::int AS count FROM wiki_financing_radar_candidates WHERE candidate_key='leased'")).rows[0].count, 1);
    const replay = await candidateStore.writeFinancingRadarScan({ executionLease: scanLease, run: scan, candidates: [{ storageKey: "must-not-insert" }] });
    assert.equal(replay.replayed, true);
    assert.equal((await query("SELECT COUNT(*)::int AS count FROM wiki_financing_radar_candidates WHERE candidate_key='must-not-insert'")).rows[0].count, 0);
    const scanMeta = (await query("SELECT value FROM wiki_app_state WHERE key='financingRadar'")).rows[0].value;
    assert.deepEqual(scanMeta.autoIngestSuppressions, ["preserve"]);
    await query(`CREATE FUNCTION reject_scan_candidate() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.candidate_key = 'zz-reject' THEN RAISE EXCEPTION 'scan write rejected'; END IF; RETURN NEW; END $$`);
    await query("CREATE TRIGGER reject_scan_candidate BEFORE INSERT ON wiki_financing_radar_candidates FOR EACH ROW EXECUTE FUNCTION reject_scan_candidate()");
    await assert.rejects(candidateStore.writeFinancingRadarScan({
      executionLease: { jobId: "rollback-scan", leaseId: "scan-lease" },
      run: { ...scan, id: "financing_radar_run:rollback-scan" }, candidates: [{ storageKey: "a-rollback" }, { storageKey: "zz-reject" }]
    }), /scan write rejected/);
    assert.equal((await query("SELECT COUNT(*)::int AS count FROM wiki_financing_radar_candidates WHERE candidate_key='a-rollback'")).rows[0].count, 0);
    assert.equal((await query("SELECT COUNT(*)::int AS count FROM wiki_financing_radar_runs WHERE run_key='financing_radar_run:rollback-scan'")).rows[0].count, 0);
    writeStdout("PASS incremental scan preserves newer publication, concurrent insertion, omitted records and metadata; replay skips and failure rolls back");
    await seed("admin-a");
    await seed("admin-b");
    await query("UPDATE wiki_jobs SET status='failed' WHERE id IN ('admin-a','admin-b')");
    const readAdmin = async key => ({ ...(await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].data, storageKey: key });
    const adminA = await readAdmin("admin-a");
    const adminB = await readAdmin("admin-b");
    await candidateStore.patchFinancingRadarCandidate(adminB, { sourceText: "newer evidence" });
    const adminConflict = await candidateStore.commitFinancingRadarMutation({
      expectedRadar: { candidates: [adminA, adminB] },
      nextRadar: { candidates: [adminA, adminB].map(c => ({ ...c, autoIngestJobId: "" })) }
    });
    assert.equal(adminConflict.code, "RADAR_CANDIDATE_WRITE_CONFLICT");
    assert.equal((await readAdmin("admin-a")).autoIngestJobId, "admin-a");
    await query("UPDATE wiki_jobs SET status='running' WHERE id='admin-a'");
    const activeAdmin = await candidateStore.commitFinancingRadarMutation({
      expectedRadar: { candidates: [adminA] }, nextRadar: { candidates: [{ ...adminA, autoIngestJobId: "" }] }
    });
    assert.equal(activeAdmin.code, "RADAR_CANDIDATE_JOB_ACTIVE");
    await query("UPDATE wiki_jobs SET status='failed' WHERE id='admin-a'");
    const suppressed = await candidateStore.patchFinancingRadarCandidate(adminA, { autoIngestSuppression: { blocked: true } });
    const unsuppressed = { ...suppressed }; delete unsuppressed.autoIngestSuppression;
    const restored = await candidateStore.commitFinancingRadarMutation({
      expectedRadar: { candidates: [suppressed], autoIngestSuppressions: ["preserve"] },
      nextRadar: { candidates: [unsuppressed], autoIngestSuppressions: [] }
    });
    assert.equal(restored.ok, true);
    assert.equal(Object.hasOwn(await readAdmin("admin-a"), "autoIngestSuppression"), false);
    assert.deepEqual((await query("SELECT value FROM wiki_app_state WHERE key='financingRadar'")).rows[0].value.autoIngestSuppressions, []);
    writeStdout("PASS admin conflict rolls back earlier patches; active jobs block reset; suppression removal and metadata commit atomically");
    await seed("budget-wait-retry");
    const retryCandidate = await readAdmin("budget-wait-retry");
    const retryMutation = { expectedRadar: { candidates: [retryCandidate] },
      nextRadar: { candidates: [{ ...retryCandidate, autoIngestJobId: "", autoIngestStatus: "retrying" }] },
      requireTerminalBinding: true };
    assert.equal((await candidateStore.commitFinancingRadarMutation(retryMutation)).code, "RADAR_CANDIDATE_JOB_ACTIVE");
    await query("DELETE FROM wiki_jobs WHERE id='budget-wait-retry'");
    assert.equal((await candidateStore.commitFinancingRadarMutation(retryMutation)).code, "RADAR_CANDIDATE_JOB_UNCONFIRMED");
    assert.equal((await readAdmin("budget-wait-retry")).autoIngestJobId, "budget-wait-retry");
    await query("INSERT INTO wiki_jobs (id, job_type, status, data) VALUES ('budget-wait-retry', 'ingest-materials', 'failed', '{}'::jsonb)");
    const terminalRetry = await readAdmin("budget-wait-retry");
    const confirmedRetry = { ...retryMutation, expectedRadar: { candidates: [terminalRetry] },
      nextRadar: { candidates: [{ ...terminalRetry, autoIngestJobId: "", autoIngestStatus: "retrying" }] } };
    assert.equal((await candidateStore.commitFinancingRadarMutation(confirmedRetry)).ok, true);
    assert.equal((await candidateStore.commitFinancingRadarMutation(confirmedRetry)).code, "RADAR_CANDIDATE_WRITE_CONFLICT");
    writeStdout("PASS budget recovery requires persisted terminal job; missing/active bindings rejected and duplicate transition conflicts");
    await seed("delete-linked");
    const deletedEntry = { id: "entry-delete", type: "公司", title: "Deleted company", sourceIds: [] };
    await query("INSERT INTO wiki_entries (id, data) VALUES ($1, $2::jsonb)", [deletedEntry.id, JSON.stringify(deletedEntry)]);
    await query("UPDATE wiki_financing_radar_candidates SET data=data || $1::jsonb WHERE candidate_key='delete-linked'", [JSON.stringify({
      companyName: "Deleted company", sourceUrl: "https://example.com/deleted", entryId: deletedEntry.id,
      autoIngestEntryId: deletedEntry.id, autoIngestStatus: "succeeded"
    })]);
    const entryDeletes = createPostgresEntryWriteStore({ query, withClient,
      hydrateIndustryReportEntry: async entry => entry, prepareRadarDeletionSuppression: suppressRadarCandidatesForDeletedEntry,
      stableHash: () => "hash", dateOrNull: value => value || null
    });
    assert.equal((await entryDeletes.deleteEntryRecord(deletedEntry.id)).code, "RADAR_CANDIDATE_JOB_ACTIVE");
    assert.equal((await query("SELECT COUNT(*)::int AS n FROM wiki_entries WHERE id=$1", [deletedEntry.id])).rows[0].n, 1);
    await query("UPDATE wiki_jobs SET status='completed' WHERE id='delete-linked'");
    await query(`CREATE FUNCTION reject_entry_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'delete rejected'; END $$`);
    await query("CREATE TRIGGER reject_entry_delete BEFORE DELETE ON wiki_entries FOR EACH ROW EXECUTE FUNCTION reject_entry_delete()");
    assert.equal((await entryDeletes.deleteEntryRecord(deletedEntry.id)).ok, false);
    assert.equal((await readAdmin("delete-linked")).autoIngestStatus, "succeeded");
    assert.equal((await query("SELECT value FROM wiki_app_state WHERE key='financingRadar'")).rows[0].value.autoIngestSuppressions["https://example.com/deleted"], undefined);
    await query("DROP TRIGGER reject_entry_delete ON wiki_entries");
    const deleted = await entryDeletes.deleteEntryRecord(deletedEntry.id, { reason: "wrong entity" });
    assert.equal(deleted.ok, true, deleted.error);
    assert.equal(deleted.radarSuppressionCommitted, true);
    assert.equal((await query("SELECT COUNT(*)::int AS n FROM wiki_entries WHERE id=$1", [deletedEntry.id])).rows[0].n, 0);
    const protectedCandidate = await readAdmin("delete-linked");
    assert.equal(protectedCandidate.autoIngestStatus, "suppressed");
    assert.equal(protectedCandidate.autoIngestDraftId, "draft-delete-linked");
    assert.equal(protectedCandidate.autoIngestSuppression.previousJobId, "delete-linked");
    writeStdout("PASS entry deletion and radar suppression commit atomically, preserve drafts, block active jobs and roll back together on failure");
    await jobs.cleanupJobs({ maxCompleted: 0, maxAgeMs: 1 });
    assert.equal((await query("SELECT COUNT(*)::int AS count FROM wiki_jobs WHERE id IN ('ack-rollback','leased')")).rows[0].count, 2);
    writeStdout("PASS retention cannot delete jobs with unresolved recovery intents");

    await seed("budget-old");
    await seed("budget-new");
    await query(`UPDATE wiki_jobs SET status='running', lease_id='budget-lease',
      lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id IN ('budget-old','budget-new')`);
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestTaskId":"budget-task"}'::jsonb
      WHERE candidate_key='budget-old'`);
    const budgetIdentity = { taskId: "budget-task", candidateKey: "budget-old", jobId: "budget-old", leaseId: "budget-lease" };
    assert.equal((await modelBudgets.readRadarModelBudget(budgetIdentity)).revision, null);
    const budgetCheckpoint = { taskId: "budget-task", calls: [{ id: "reserved-before-crash", status: "reserved" }] };
    assert.equal((await modelBudgets.writeRadarModelBudget(budgetIdentity, budgetCheckpoint)).revision, 1);
    const competingBudgets = await Promise.all([1, 2].map(value => modelBudgets.writeRadarModelBudget(
      budgetIdentity, { ...budgetCheckpoint, update: value }, { expectedRevision: 1 })));
    assert.equal(competingBudgets.filter(result => result.ok).length, 1);
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestJobId":"budget-new"}'::jsonb
      WHERE candidate_key='budget-old'`);
    assert.equal((await modelBudgets.writeRadarModelBudget(budgetIdentity, { taskId: "budget-task", calls: [] }, { expectedRevision: 2 })).ok, false);
    const newBudgetIdentity = { ...budgetIdentity, jobId: "budget-new" };
    const sharedBudget = await modelBudgets.readRadarModelBudget(newBudgetIdentity);
    assert.equal(sharedBudget.checkpoint.calls[0].id, "reserved-before-crash");
    assert.equal(sharedBudget.revision, 2);
    writeStdout("PASS model budget persists across job attempts, rejects former binding and admits one revision writer");

    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE candidate_key='budget-old' FOR UPDATE");
      await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 second' WHERE id='budget-new'");
      let firstFence;
      const fenced = new Promise(resolve => { firstFence = resolve; });
      const waitingBudget = createPostgresRadarModelBudgetStore({ withClient: fn => withClient(client => fn({
        query: async (sql, params) => {
          const result = await client.query(sql, params);
          if (sql.includes("execution_owner") && result.rows.length) firstFence();
          return result;
        }
      })) });
      const waiting = waitingBudget.writeRadarModelBudget(newBudgetIdentity, { ...budgetCheckpoint, update: "must-not-save" }, { expectedRevision: 2 });
      await fenced;
      await blocker.query("SELECT pg_sleep(1.1)");
      await blocker.query("COMMIT");
      assert.equal((await waiting).code, "JOB_EXECUTION_LEASE_LOST");
      assert.equal((await query("SELECT revision FROM wiki_pipeline_stage_checkpoints WHERE namespace='radar-model-budget-v1'")).rows[0].revision, "2");
      writeStdout("PASS model budget rejects lease expiry while waiting on the candidate lock");
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }

    await seed("budget-migration");
    await query(`UPDATE wiki_jobs SET status='running', lease_id='migration-old',
      lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id='budget-migration'`);
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestTaskId":"migration-task"}'::jsonb
      WHERE candidate_key='budget-migration'`);
    const initializer = createFinancingModelBudgetInitializationService({ getPolicy: () => ({
      maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000, outputTokenLimit: 64
    }) });
    const sessions = createFinancingModelBudgetSessionService({ store: modelBudgets, createBudgetService: createModelCallBudgetService,
      initializeCheckpoint: initializer.initialize });
    const migratingIdentity = { taskId: "migration-task", candidateKey: "budget-migration", jobId: "budget-migration", leaseId: "migration-old" };
    const migrating = await sessions.open({ identity: migratingIdentity });
    const request = { operation: "analysis", model: "test", requestRevision: "test-hash", maxTokens: 100 };
    assert.equal((await migrating.budget.reserve(request)).ok, true);
    const beforeMigrationRestart = await modelBudgets.readRadarModelBudget(migratingIdentity);
    assert.equal(beforeMigrationRestart.checkpoint.migration.history.autoIngestAttempts, 1);
    assert.equal(beforeMigrationRestart.checkpoint.migrationReserve.usageUnknown, true);
    await query("UPDATE wiki_jobs SET lease_id='migration-new' WHERE id='budget-migration'");
    const resumedMigration = await sessions.open({ identity: { ...migratingIdentity, leaseId: "migration-new" } });
    assert.equal((await resumedMigration.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
    assert.equal(resumedMigration.budget.snapshot().migration.migratedAt, beforeMigrationRestart.checkpoint.migration.migratedAt);
    writeStdout("PASS automatic budget migration preserves unknown history and cannot regrant after lease restart");

    await seed("legacy-budget-identity");
    await query(`UPDATE wiki_jobs SET status='running', lease_id='legacy-lease',
      lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id='legacy-budget-identity'`);
    const legacyExecution = { jobId: "legacy-budget-identity", leaseId: "legacy-lease" };
    const oldIdentitySnapshot = await modelBudgets.readRadarModelBudgetCandidate(legacyExecution);
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"sourceText":"new evidence"}'::jsonb
      WHERE candidate_key='legacy-budget-identity'`);
    assert.equal((await modelBudgets.bindRadarModelBudgetIdentity(legacyExecution, oldIdentitySnapshot.candidate, "must-not-bind")).conflict, true);
    const identityService = createFinancingModelBudgetIdentityService({ store: modelBudgets });
    const resolvedIdentity = await identityService.resolve(legacyExecution);
    assert.equal(resolvedIdentity.ok, true);
    assert.equal(resolvedIdentity.task.candidateKey, "legacy-budget-identity");
    assert.equal((await identityService.resolve(legacyExecution)).task.taskId, resolvedIdentity.task.taskId);
    const reboundIdentityCandidate = (await modelBudgets.readRadarModelBudgetCandidate(legacyExecution)).candidate;
    assert.equal(reboundIdentityCandidate.autoIngestAttempts, 1);
    assert.equal(reboundIdentityCandidate.autoIngestDraftId, "draft-legacy-budget-identity");
    assert.equal(reboundIdentityCandidate.sourceText, "new evidence");
    assert.equal((await modelBudgets.bindRadarModelBudgetIdentity(legacyExecution, reboundIdentityCandidate, "replacement")).conflict, true);
    await seed("ambiguous-budget-identity");
    await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestJobId":"legacy-budget-identity"}'::jsonb
      WHERE candidate_key='ambiguous-budget-identity'`);
    assert.equal((await identityService.resolve(legacyExecution)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
    assert.equal((await identityService.resolve({ ...legacyExecution, leaseId: "wrong" })).code, "JOB_EXECUTION_LEASE_LOST");
    writeStdout("PASS legacy budget identity backfill preserves history, rejects stale snapshots, ambiguity and obsolete leases");
    await verifyScanBudget({ seed, query, modelBudgets, sessions, request });
    await verifyScanQueue({ jobs, query });
    await verifyScanArtifacts({ jobs, query, seed });
    await verifyScanCommitFences({ seed, query, candidateStore });
    await verifyScanProjectionRetry({ seed, query, candidateStore });
    await verifyScanRecovery({ jobs, query, sessions, request });
    await verifyScanRetryWait({ jobs, query, sessions, request });
    await verifyJobFinalization({ pool, query, seed });
    await verifyJobLeaseClocks({ pool, query, seed });
    await verifyJobRenewal({ pool, query, withClient, seed });
    await verifyCandidateBudget({ seed, query, pool, withClient, candidateStore, modelBudgets, sessions, initializer, request });
    writeStdout("PASS candidate budget binds exact lease version, rejects expiry after ledger wait and shares spent allowance with ingest");
    await verifyCandidateWorkFences({ seed, query, pool, candidateStore });
    await verifyCandidateNameWork({ seed, query, candidateStore });
    writeStdout("PASS candidate writes reject lock-wait expiry; database clock prevents premature claims and client clock lease distortion");
    await verifyLegacyMigration({ query, withClient });
    await verifyCheckpointIsolation({ query });
    await verifyRadarRetention({ query, pool });
    await verifyRadarHealthMetrics({ query });
    await verifyBudgetRetirement({ query, withClient, seed });
    await verifyHistoricalGrant({ query, withClient });
    await verifyRunnableSelection({ query, jobs });
    writeStdout("PASS cooldown rows cannot starve eligible jobs before per-type and global limits; due transition preserves fair ordering");
    await verifyNotificationSelection({ query });
    writeStdout("PASS durable-only notification claims do not starve new notification work before LIMIT");
    writeStdout(JSON.stringify({ ok: true, schema, checkedAt: now }));
  } finally {
    await query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  }
}

run().catch(async error => { writeStderr(error.stack || error); if (!pool.ended) await pool.end(); process.exitCode = 1; });
