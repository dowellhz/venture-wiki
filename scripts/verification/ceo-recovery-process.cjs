"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { createJobManager } = require("../../storage/jobs/job-manager.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { createPostgresCompanyCeoRecoveryStore } = require("../../storage/postgres/person/postgres-company-ceo-recovery-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { createCompanyCeoRecoveryJobService } = require("../../company/company-ceo-recovery-job.js");
const { createPersonCeoIngestService } = require("../../person/ceo/person-ceo-ingest-service.js");
const { buildPersonCeoEnrichmentJobs } = require("../../person/ceo/person-ceo-enrichment-queue.js");
const { createIngestWorkerService } = require("../../ingest/ingest-worker-service.js");
const { dateOrNull, stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");
const { writeStderr } = require("../../shared/cli-output.js");

const companyId = "ceo-process-company";
const jobId = "ceo-process-job";

function parseTarget(args) {
  const [host, port, schema, fault] = args;
  if (args.length !== 4 || host !== "/tmp" || !/^\d+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^rag_recovery_check_\d+$/.test(schema || "") || !["after-model-checkpoint", ""].includes(fault)) {
    throw new Error("Invalid disposable CEO recovery worker target");
  }
  return { target: { host, port: +port, database: "postgres" }, schema, fault };
}

function runProcess({ target, schema, fault, workerFile = __filename }) {
  const args = [target.host, String(target.port), schema, fault];
  parseTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(workerFile, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report;
    let failure;
    let stderr = "";
    const timer = setTimeout(() => {
      failure = new Error("CEO recovery worker exceeded 30s deadline");
      child.kill("SIGKILL");
    }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) failure = new Error("Unexpected CEO recovery barrier");
      else report = message;
      if (fault || failure) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) {
        return reject(new Error(`CEO recovery worker failed: ${code}/${signal}: ${stderr}`));
      }
      resolve(report);
    });
  });
}

async function verifyCeoRecoveryProcess({ query, target, schema }) {
  await query(`UPDATE wiki_jobs SET status='completed', lease_id='', lease_expires_at=NULL,
    completed_at=clock_timestamp(), outcome='completed'
    WHERE status IN ('queued','running')`);
  const payload = {
    ceoRecoveryVersion: 1,
    entryId: companyId,
    entryRevision: 1,
    companyName: "强杀恢复公司",
    actor: "进程恢复验收",
    attempt: 1,
    retryLimit: 3,
    retryDeadline: "2099-01-01T00:00:00.000Z",
    notBefore: ""
  };
  const company = { id: companyId, type: "公司", status: "已发布", title: payload.companyName, peopleLinks: [] };
  await query("INSERT INTO wiki_entries(id,title,entry_type,status,data,revision) VALUES($1,$2,'公司','已发布',$3,1)",
    [companyId, company.title, JSON.stringify(company)]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,checkpoint,version,data)
    VALUES($1,'company-ceo-recovery','queued',$2,'{}',1,$3)`,
  [jobId, JSON.stringify(payload), JSON.stringify({ id: jobId, type: "company-ceo-recovery", status: "queued", payload, checkpoint: {}, version: 1 })]);

  const first = await runProcess({ target, schema, fault: "after-model-checkpoint" });
  assert.equal(first.modelCalls, 1);
  const interrupted = (await query("SELECT status,checkpoint,lease_id FROM wiki_jobs WHERE id=$1", [jobId])).rows[0];
  assert.equal(interrupted.status, "running");
  assert.deepEqual(interrupted.checkpoint.ceoRecoveryModel.names, ["李四"]);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_entries WHERE id='ceo-process-person'")).rows[0].count, 0);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [jobId]);

  const completed = await runProcess({ target, schema, fault: "" });
  assert.equal(completed.modelCalls, 0, "replacement worker must reuse the durable model result");
  const terminal = (await query("SELECT status,checkpoint,lease_id,result FROM wiki_jobs WHERE id=$1", [jobId])).rows[0];
  assert.equal(terminal.status, "completed");
  assert.equal(terminal.lease_id, "");
  assert.deepEqual(terminal.checkpoint.ceoRecoveryModel.names, ["李四"]);
  assert.deepEqual(terminal.checkpoint.ceoRecoveryCommit.ceoNames, ["李四"]);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_entries WHERE id='ceo-process-person' AND entry_type='人物' AND title='李四'")).rows[0].count, 1);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_jobs WHERE job_type='person-ceo-enrichment' AND payload->>'companyId'=$1", [companyId])).rows[0].count, 1);
}

async function worker(args) {
  const { target, schema, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  let modelCalls = 0;
  try {
    const jobStore = createPostgresJobStore({ query, withClient, getPool: async () => pool, ensureSchema: async () => {}, dateOrNull });
    const recoveryStore = createPostgresCompanyCeoRecoveryStore({
      withClient,
      prepareEntryForStorage: async entry => ({ entry }),
      upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, { stableHash, dateOrNull }),
      upsertIndustryReportWithClient: async () => {}
    });
    const recoveryService = createCompanyCeoRecoveryJobService({
      enqueuePersistedJob: async (id, job) => jobStore.upsertJob({ ...job, id }),
      prepareBudget: async (_job, context) => ({ ok: true, context }),
      readRecoveryState: recoveryStore.readRecoveryState,
      readRecoveryPersons: recoveryStore.readRecoveryPersons,
      extractCompanyCeoNames: async (_company, context) => {
        const saved = context.checkpointData?.ceoRecoveryModel;
        if (Array.isArray(saved?.names)) return saved.names;
        modelCalls += 1;
        await context.checkpoint({ ceoRecoveryModel: { version: 1, names: ["李四"] } });
        if (fault === "after-model-checkpoint") {
          process.send({ phase: fault, modelCalls });
          await new Promise(() => {});
        }
        return ["李四"];
      },
      ceoIngestService: createPersonCeoIngestService({ now: () => "2026-09-30T08:00:00.000Z", id: () => "ceo-process-person" }),
      commitRecovery: recoveryStore.commitRecovery,
      buildCeoEnrichmentJobs: buildPersonCeoEnrichmentJobs,
      now: () => "2026-09-30T08:00:00.000Z"
    });
    const manager = createJobManager({ id: () => randomUUID(), appendAuditEvent: async () => {}, jobStore,
      jobHeartbeatIntervalMs: 60000 });
    const lifecycle = {
      activeCount: manager.getActiveJobCount,
      cleanup: manager.cleanupPersistedJobs,
      isAbortError: manager.isAbortError,
      markForResume: manager.markActiveJobsForResume,
      resume: manager.resumePersistedJobs,
      signalWithTimeout: manager.signalWithTimeout
    };
    const ingestWorker = createIngestWorkerService({
      lifecycle,
      persistentJobStore: jobStore,
      companyCeoRecoveryJobService: recoveryService,
      staleRunningMs: 1,
      staleCleanupIntervalMs: 60000,
      now: () => new Date().toISOString(),
      setTimer: () => ({ unref() {} }),
      clearTimer: () => {},
      log: message => writeStderr(`${message}\n`),
      reportError: error => writeStderr(`${error?.stack || error}\n`)
    });
    await ingestWorker.start();
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const row = (await query("SELECT status FROM wiki_jobs WHERE id=$1", [jobId])).rows[0];
      if (row?.status === "completed") {
        process.send({ phase: "completed", modelCalls });
        await pool.end();
        process.disconnect();
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const stalled = (await query("SELECT status,error,payload,checkpoint,lease_id,lease_expires_at FROM wiki_jobs WHERE id=$1", [jobId])).rows[0];
    throw new Error(`CEO recovery job did not complete: ${JSON.stringify(stalled)}`);
  } finally {
    if (!pool.ended) await pool.end().catch(() => {});
  }
}

if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });

module.exports = { parseTarget, runProcess, verifyCeoRecoveryProcess };
