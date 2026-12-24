"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID, createHash } = require("node:crypto");
const { Pool } = require("pg");
const { createPublicationGenerationFixture } = require("./publication-generation-fixture.cjs");
const { createIngestStateRepository } = require("../../ingest/ingest-state-repository.js");
const { createWikiRepositoryV2 } = require("../../repositories/wiki-repository-v2.js");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { upsertDraftWithClient } = require("../../storage/postgres/postgres-draft-record-access.js");
const { upsertPipelineItemWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { finalizeJobWithClient } = require("../../storage/postgres/jobs/postgres-job-write-repository.js");
const { createPostgresJobLeaseStore } = require("../../storage/postgres/jobs/postgres-job-lease-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { prepareFinancingPublicationLinks } = require("../../radar-company/financing-publication-link.js");
const { writeStderr } = require("../../shared/cli-output.js");
const id = "process-publication", taskId = `${id}-business`;
const payload = { companyName: "进程发布公司", background: true, origin: "financing_radar",
  radarTask: { version: 1, taskId, candidateKey: id, attemptId: id },
  materials: [{ title: "融资来源", text: "进程发布公司是一家企业数据软件公司，为企业提供资料检索、业务分析、自动化工作流与数据管理产品。公司于2026年9月完成A轮融资5000万元，将用于研发和客户服务。", path: "https://example.test/publication" }] };
function parseTarget(args) {
  const [host, port, schema, fault] = args;
  if (args.length !== 4 || host !== "/tmp" || !/^\d+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^radar_fence_check_\d+$/.test(schema || "") || !["after-identity", "after-model", "after-initial", "after-search", "after-target", "after-checkpoint", "after-commit", ""].includes(fault)) {
    throw new Error("Invalid disposable publication worker target");
  }
  return { target: { host, port: +port, database: "postgres" }, schema, fault };
}
function runProcess({ target, schema, fault }) {
  const args = [target.host, String(target.port), schema, fault]; parseTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report, failure, stderr = "";
    const timer = setTimeout(() => { failure = new Error("Publication worker exceeded 30s deadline"); child.kill("SIGKILL"); }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) {
        failure = new Error(`Unexpected publication barrier: expected ${fault || "completed"}, received ${message.phase}; ${JSON.stringify(message.result || {})}`); child.kill("SIGKILL"); return;
      }
      report = message; if (fault) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) return reject(new Error(`Publication worker failed: ${code}/${signal}: ${stderr}`));
      resolve(report);
    });
  });
}
async function verifyPublicationProcessRecovery(deps) {
  const { query } = deps;
  await query("INSERT INTO wiki_jobs(id,job_type,status,payload) VALUES ($1,'ingest','queued',$2::jsonb)", [id, JSON.stringify(payload)]);
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES ($1,$2::jsonb)", [id,
    JSON.stringify({ companyName: payload.companyName, autoIngestJobId: id, autoIngestTaskId: taskId, autoIngestStatus: "running" })]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`,
  [`radar-model-budget-v1:${taskId}`, id, JSON.stringify({ version: 1, taskId,
    limits: { maxCalls: 3, maxTokens: 10000, maxDurationMs: 600000 }, startedAt: Date.now(), calls: [], requestOutputTokenLimit: 512 })]);
  const readJob = async () => (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  const readLedger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  const expire = async () => query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
  const identity = await runProcess({ ...deps, fault: "after-identity" });
  assert.equal(identity.identityReviews, 1); assert.equal(identity.generations, 0);
  assert.equal(identity.searches, 1);
  const identityCheckpoint = Object.values((await readJob()).checkpoint).find(record => record?.artifactsByStage?.response?.result?.value?.reviews);
  assert.ok(identityCheckpoint.artifactsByStage.response.result.value.reviews.length);
  assert.equal((await readLedger()).calls.length, 1);
  await expire();
  const first = await runProcess({ ...deps, fault: "after-model" });
  assert.equal(first.generations, 1); assert.equal(first.searches, 0);
  assert.equal(first.identityReviews, 0); assert.equal(first.preparationSearches, 0); assert.equal(first.targetedSearches, 0);
  const modelCheckpoint = Object.values((await readJob()).checkpoint).find(record => record?.artifactsByStage?.response?.result?.value?.sections);
  assert.ok(modelCheckpoint.artifactsByStage.response.result.value.sections.核心业务);
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id LIKE $1", [`${id}-%`])).rowCount, 0);
  await expire();
  const restoredModel = await runProcess({ ...deps, fault: "after-initial" });
  assert.equal(restoredModel.generations, 0); assert.equal(restoredModel.identityReviews, 0); assert.equal(restoredModel.searches, 0);
  const initial = Object.values((await readJob()).checkpoint.ingestMaterials)[0].initialAnalysisResult;
  const draftId = initial.draft.id, sourceId = initial.source.id;
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id=$1", [draftId])).rowCount, 1);
  await expire();
  const searched = await runProcess({ ...deps, fault: "after-search" });
  assert.equal(searched.identityReviews, 0); assert.equal(searched.generations, 0); assert.equal(searched.searches, 1);
  assert.equal(searched.preparationSearches, 0); assert.equal(searched.targetedSearches, 1);
  await expire();
  const targeted = await runProcess({ ...deps, fault: "after-target" });
  assert.equal(targeted.identityReviews, 0); assert.equal(targeted.generations, 1); assert.equal(targeted.searches, 0);
  const stage = Object.values((await readJob()).checkpoint.ingestMaterials)[0].financingSupplementStage;
  assert.equal(stage.analysisResult.draft.id, draftId); assert.equal(stage.analysisResult.source.id, sourceId);
  const savedDrafts = await query("SELECT id FROM wiki_drafts WHERE id LIKE $1", [`${id}-%`]);
  assert.deepEqual(savedDrafts.rows.map(row => row.id), [draftId]);
  await expire();
  const prepared = await runProcess({ ...deps, fault: "after-checkpoint" });
  assert.equal(prepared.identityReviews, 0); assert.equal(prepared.generations, 0); assert.equal(prepared.searches, 0); assert.equal(prepared.archives, 1);
  const checkpointJob = await readJob(), ledger = await readLedger();
  assert.ok(checkpointJob.checkpoint.ingestPublication);
  assert.equal(checkpointJob.status, "running");
  assert.equal(ledger.calls.length, 3);
  assert.deepEqual(ledger.calls.map(call => call.status), ["reserved", "reserved", "succeeded"],
    "processes killed while confirming model output retain conservative reservations");
  assert.deepEqual(ledger.calls.map(call => call.operation), ["company_source_relevance", "initial-analysis", "target-analysis"]);
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id=$1", [id])).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id=$1", [draftId])).rowCount, 1);
  // Accelerate only the disposable lease, after observing the child has exited.
  await expire();
  assert.equal((await runProcess({ ...deps, fault: "after-commit" })).generations, 0);
  const committedJob = await readJob();
  assert.notEqual(committedJob.lease_id, checkpointJob.lease_id);
  assert.equal(committedJob.status, "running");
  assert.equal(Number(committedJob.version), Number(checkpointJob.version) + 1);
  assert.deepEqual(committedJob.checkpoint, checkpointJob.checkpoint);
  assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [id])).rows[0].data.autoIngestStatus, "succeeded");
  await query("UPDATE wiki_entries SET data=jsonb_set(data,'{companyIntro}','\"后续编辑\"') WHERE id=$1", [id]);
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"后续来源\"') WHERE id=$1", [sourceId]);
  await expire();
  const completed = await runProcess({ ...deps, fault: "" });
  assert.equal(completed.identityReviews, 0); assert.equal(completed.searches, 0); assert.equal(completed.archives, 0);
  assert.equal(completed.generations, 0); assert.equal(completed.result.autoApproved, true);
  assert.equal(completed.result.publicationVersion.versionNo, 1);
  const terminalJob = await readJob();
  assert.equal(terminalJob.status, "completed");
  assert.equal(terminalJob.lease_id, "");
  assert.equal(Number(terminalJob.version), Number(committedJob.version) + 2);
  assert.equal(terminalJob.result.publicationVersion.id, completed.result.publicationVersion.id);
  assert.deepEqual((await readJob()).checkpoint, checkpointJob.checkpoint);
  assert.deepEqual(await readLedger(), ledger, "recovery must not reset or reserve more budget");
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [id])).rows[0].data.companyIntro, "后续编辑");
  assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id=$1", [sourceId])).rows[0].data.parsedText, "后续来源");
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id=$1", [draftId])).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_entry_versions WHERE entry_id=$1", [id])).rowCount, 1);
  assert.equal((await query("SELECT draft_id FROM wiki_entry_publication_receipts WHERE draft_id=$1", [draftId])).rowCount, 1);
}
async function worker(args) {
  const { target, schema, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public` });
  const query = pool.query.bind(pool);
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  let fixture;
  const barrier = async phase => { process.send({ phase, ...fixture.counters }); await new Promise(() => {}); };
  try {
    const jobs = createPostgresJobLeaseStore({ getPool: async () => pool, withClient, ensureSchema: async () => {}, mapJobRow: row => row });
    const job = await jobs.claimJob(id, { leaseId: randomUUID(), leaseDurationMs: 60000 });
    assert.ok(job, "job must be claimed by a fresh lease");
    const options = { stableHash: value => createHash("sha256").update(JSON.stringify(value)).digest("hex"), dateOrNull: () => null };
    const commits = createPostgresEntryCommitStore({ withClient, ...options, prepareRadarPublicationLinks: prepareFinancingPublicationLinks,
      prepareEntryForStorage: async entry => ({ entry }), upsertSourceWithClient, upsertPipelineItemWithClient,
      upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, options),
      upsertDraftWithClient: (client, draft) => upsertDraftWithClient(client, draft, options) });
    const store = { isEnabled: () => true,
      readIngestContext: async () => ({
        entries: (await query("SELECT data FROM wiki_entries WHERE id=$1", [id])).rows.map(row => row.data),
        sources: (await query("SELECT data FROM wiki_sources_core WHERE id LIKE $1", [`${id}-%`])).rows.map(row => ({ ...row.data, ingestActiveUsageTypes: ["公司"] })),
        drafts: [], pipeline: []
      }), ...createPostgresRadarModelBudgetStore({ withClient }), ...commits,
      commitApprovedDraftState: async input => {
        const result = await commits.commitApprovedDraftState(input); assert.equal(result.ok, true, result.error);
        if (fault === "after-commit") await barrier(fault);
        return result;
      } };
    const repository = createIngestStateRepository({ wikiRepositoryV2: createWikiRepositoryV2({ postgresWikiStore: store }) });
    fixture = createPublicationGenerationFixture({ id, title: payload.companyName, repository,
      modelBudgetContextService: createServerRadarModelBudgetRuntime(store) });
    const context = { jobId: id, executionLease: { jobId: id, leaseId: job.lease_id }, checkpointData: job.checkpoint,
      checkpoint: async patch => {
        const saved = await query(`UPDATE wiki_jobs SET checkpoint=COALESCE(checkpoint,'{}'::jsonb)||$2::jsonb
          WHERE id=$1 AND lease_id=$3 AND status='running' AND lease_expires_at>clock_timestamp()`, [id, JSON.stringify(patch), job.lease_id]);
        assert.equal(saved.rowCount, 1);
        const modelResults = Object.entries(patch).filter(([key]) => key.startsWith("companyModelResult_")).map(([, value]) => value.artifactsByStage?.response?.result?.value);
        if (fault === "after-identity" && modelResults.some(value => value?.reviews)) await barrier(fault);
        if (fault === "after-model" && modelResults.some(value => value?.sections)) await barrier(fault);
        const records = Object.values(patch.ingestMaterials || {});
        if (fault === "after-initial" && records.some(record => record.initialAnalysisResult)) await barrier(fault);
        if (fault === "after-search" && records.some(record => record.financingSupplementStage?.status === "searched")) await barrier(fault);
        if (fault === "after-target" && records.some(record => record.financingSupplementStage?.status === "analyzed")) await barrier(fault);
        if (fault === "after-checkpoint" && patch.ingestPublication) await barrier(fault);
        return { ok: true };
      } };
    const result = await fixture.service.ingestMaterials(job.payload, context);
    assert.equal(result.ok, true, JSON.stringify(result));
    const finalized = await withClient(client => finalizeJobWithClient(client, { id, type: job.job_type,
      leaseId: job.lease_id, status: "completed", result, outcome: "published" }));
    assert.equal(finalized.rowCount, 1);
    assert.equal(await jobs.claimJob(id, { leaseId: randomUUID(), leaseDurationMs: 60000 }), null, "completed work cannot regress to running");
    process.send({ phase: "completed", ...fixture.counters, result });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { parseTarget, verifyPublicationProcessRecovery };
