"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { createPostgresJobLeaseStore } = require("../../storage/postgres/jobs/postgres-job-lease-store.js");
const { finalizeJobWithClient } = require("../../storage/postgres/jobs/postgres-job-write-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { createPostgresVectorStore } = require("../../storage/postgres/postgres-vector-store.js");
const { createEmbeddingProvider } = require("../../rag/embedding-rag/embedding-provider.js");
const { createEmbeddingRagService } = require("../../rag/embedding-rag/embedding-rag-service.js");
const { createRerankerService } = require("../../rag/reranker-service.js");
const { writeStderr } = require("../../shared/cli-output.js");
const fixtureVector = () => Array.from({ length: 20000 }, (_, i) => i % 2 ? 0.1234567890123456 : 0.9876543210987654);
const id = "rag-recovery", taskId = "rag-recovery-business";
const payload = { origin: "financing_radar", companyName: "RAG fixture",
  radarTask: { version: 1, taskId, candidateKey: id, attemptId: id } };

function parseTarget(args) {
  const [host, port, schema, fault] = args;
  if (args.length !== 4 || host !== "/tmp" || !/^\d+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^rag_recovery_check_\d+$/.test(schema || "") || !["after-artifact", "after-embedding", "after-rerank", "after-section", ""].includes(fault)) {
    throw new Error("Invalid disposable RAG worker target");
  }
  return { target: { host, port: +port, database: "postgres" }, schema, fault };
}
function runProcess({ target, schema, fault, workerFile = __filename, validate = parseTarget, cwd }) {
  const args = [target.host, String(target.port), schema, fault]; validate(args);
  return new Promise((resolve, reject) => {
    const child = fork(workerFile, args, { cwd, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report, failure, stderr = "";
    const timer = setTimeout(() => { failure = new Error("RAG worker exceeded 30s deadline"); child.kill("SIGKILL"); }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) failure = new Error("Unexpected RAG barrier");
      else report = message;
      if (fault || failure) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) return reject(new Error(`RAG worker failed: ${code}/${signal}: ${stderr}`));
      resolve(report);
    });
  });
}
async function verifyRagRecovery({ query, target, schema }) {
  await query("INSERT INTO wiki_jobs(id,job_type,status,payload) VALUES ($1,'ingest','queued',$2::jsonb)", [id, JSON.stringify(payload)]);
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES ($1,$2::jsonb)", [id,
    JSON.stringify({ companyName: payload.companyName, autoIngestJobId: id, autoIngestTaskId: taskId, autoIngestStatus: "running" })]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`,
  [`radar-model-budget-v1:${taskId}`, id, JSON.stringify({ version: 1, taskId,
    limits: { maxCalls: 2, maxTokens: 100000, maxDurationMs: 600000 }, startedAt: Date.now(), calls: [], requestOutputTokenLimit: 512 })]);
  const ledger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  const job = async () => (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
  const expected = [
    ["after-artifact", { embeddings: 1, searches: 0, reranks: 0 }],
    ["after-embedding", { embeddings: 0, searches: 0, reranks: 0 }],
    ["after-rerank", { embeddings: 0, searches: 1, reranks: 1 }],
    ["after-section", { embeddings: 0, searches: 1, reranks: 0 }],
    ["", { embeddings: 0, searches: 0, reranks: 0 }]
  ];
  let previousLease, finalLedger, checkpoint;
  for (const [fault, counts] of expected) {
    const result = await runProcess({ target, schema, fault });
    assert.deepEqual(result.counts, counts);
    const current = await job();
    assert.notEqual(current.lease_id, previousLease);
    if (fault) {
      assert.equal(current.status, "running");
      previousLease = current.lease_id;
      if (fault === "after-artifact") {
        assert(!Object.keys(current.checkpoint || {}).some(key => key.startsWith("ragModel_")));
        assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifact_bindings WHERE task_id=$1", [taskId])).rows[0].count, 1);
      }
      if (fault === "after-embedding") {
        const raw = Object.values(current.checkpoint).find(item => item?.artifactsByStage?.response)?.artifactsByStage.response.result;
        assert.equal(raw.artifactStorage, "task-artifact-v1");
        assert(raw.reference.bytes > 262144);
        assert(Buffer.byteLength(JSON.stringify(current.checkpoint)) < 10000);
        const saved = await query("SELECT byte_size FROM wiki_task_artifacts WHERE task_id=$1", [taskId]);
        assert.equal(saved.rows.length, 1);
        assert(Number(saved.rows[0].byte_size) > 262144);
      }
      if (fault === "after-rerank") finalLedger = await ledger();
      if (fault === "after-section") checkpoint = current.checkpoint;
      // Only expire a disposable lease after confirming the old process exited.
      await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    } else {
      assert.equal(current.status, "completed");
      assert.equal(current.lease_id, "");
      assert.match(result.input, /persisted vector evidence/);
      assert.deepEqual(current.checkpoint, checkpoint);
      assert.deepEqual(await ledger(), finalLedger);
    }
  }
  assert.equal(finalLedger.calls.length, 2);
  assert.deepEqual(finalLedger.calls.map(call => call.operation), ["rag_embedding", "rag_rerank"]);
  assert(finalLedger.calls.every(call => call.status === "succeeded"));
}
async function worker(args) {
  const { target, schema, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const counts = { embeddings: 0, searches: 0, reranks: 0 };
  try {
    const jobs = createPostgresJobLeaseStore({ getPool: async () => pool, withClient, ensureSchema: async () => {}, mapJobRow: row => row });
    const job = await jobs.claimJob(id, { leaseId: randomUUID(), leaseDurationMs: 60000 });
    assert.ok(job);
    const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }) };
    const writeArtifact = store.writeRadarModelArtifact;
    store.writeRadarModelArtifact = async (...input) => {
      const result = await writeArtifact(...input);
      if (result.ok && fault === "after-artifact") { process.send({ phase: fault, counts }); await new Promise(() => {}); }
      return result;
    };
    const prepared = await createServerRadarModelBudgetRuntime(store).prepare(job.payload, {
      jobId: id, executionLease: { jobId: id, leaseId: job.lease_id }, checkpointData: job.checkpoint,
      checkpoint: async patch => {
        const saved = await query(`UPDATE wiki_jobs SET checkpoint=COALESCE(checkpoint,'{}'::jsonb)||$2::jsonb
          WHERE id=$1 AND lease_id=$3 AND status='running' AND lease_expires_at>clock_timestamp()`, [id, JSON.stringify(patch), job.lease_id]);
        assert.equal(saved.rowCount, 1);
        const [key, artifact] = Object.entries(patch)[0];
        const value = artifact.artifactsByStage?.response?.result?.value;
        const phase = key.startsWith("ragModel_") ? (artifact.artifactsByStage?.response?.result?.artifactStorage || Array.isArray(value?.[0]) ? "after-embedding" : "after-rerank") : "after-section";
        if (phase === fault) { process.send({ phase, counts }); await new Promise(() => {}); }
        return { ok: true };
      }
    });
    assert.equal(prepared.ok, true, prepared.error);
    const vectors = createPostgresVectorStore({ databaseUrl: "disposable", createPool: () => pool,
      createSchemaReadinessService: () => ({ check: async () => ({ ok: true }) }) });
    const embeddingProvider = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
      readEmbeddingConfig: () => ({ enabled: true, provider: "fixture", endpoint: "https://fixture.invalid", model: "fixture" }),
      fetchImpl: async (_url, request) => { counts.embeddings++; const inputs = JSON.parse(request.body).input;
        return { ok: true, json: async () => ({ data: inputs.map((_text, index) => ({ index, embedding: fixtureVector() })) }) };
      } });
    const rerankerService = createRerankerService({ enabled: true, model: "fixture", execute: async () => {
      counts.reranks++; return { stdout: '{"scores":[0.9,0.8]}' };
    } });
    const service = createEmbeddingRagService({ templates: { note: ["Evidence"] }, intakeRules: { rag: {}, maxModelInputLength: 10000 },
      normalizeWikiText: text => text, cleanPublicPageText: text => text, embeddingProvider, rerankerService,
      vectorStore: { ...vectors, search: async options => { counts.searches++; return vectors.search(options); } } });
    const input = await service.buildModelInput({ title: "Notes", type: "note", text: "retained source" }, prepared.context);
    const result = await withClient(client => finalizeJobWithClient(client, { id, type: job.job_type,
      leaseId: job.lease_id, status: "completed", result: { input }, outcome: "completed" }));
    assert.equal(result.rowCount, 1);
    assert.equal(await jobs.claimJob(id, { leaseId: randomUUID(), leaseDurationMs: 60000 }), null);
    process.send({ phase: "completed", counts, input });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { parseTarget, runProcess, verifyRagRecovery, fixtureVector };
