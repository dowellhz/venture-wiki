"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { parseTarget, runProcess } = require("./rag-recovery-process.cjs");
const { createPostgresJobLeaseStore } = require("../../storage/postgres/jobs/postgres-job-lease-store.js");
const { finalizeJobWithClient } = require("../../storage/postgres/jobs/postgres-job-write-repository.js");
const { createPostgresIndexModelBudgetStore } = require("../../storage/postgres/indexing/postgres-index-model-budget-store.js");
const { initializeStandaloneIndexBudget, indexBudgetTargetTaskId } = require("../../ingest/material/index-model-budget-identity.js");
const { createIndexModelBudgetContextService } = require("../../ingest/material/index-model-budget-context-service.js");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const { createPostgresVectorStore } = require("../../storage/postgres/postgres-vector-store.js");
const { createEmbeddingProvider } = require("../../rag/embedding-rag/embedding-provider.js");
const { createEntrySearchIndexService } = require("../../entry/entry-search-index-service.js");
const { createEntrySearchDocumentDistillerService } = require("../../ai/entry-search-document-distiller-service.js");
const { runWorkerJob } = require("../../ingest/ingest-worker-job-runtime.js");
const { writeStderr } = require("../../shared/cli-output.js");
const id = "index-process-job", entryId = "index-process-entry";
function parseIndexTarget(args) {
  const fault = args[3];
  if (args.length !== 4 || !["", "after-distillation", "after-embedding", "after-index"].includes(fault)) throw new Error("Invalid index recovery barrier");
  const validatedFault = fault === "after-index" ? "after-section" : (fault ? "after-embedding" : "");
  return { ...parseTarget([...args.slice(0, 3), validatedFault]), fault };
}
async function verifyIndexRecovery({ query, target, schema }) {
  await query("INSERT INTO wiki_entries(id,data) VALUES($1,$2::jsonb)", [entryId,
    JSON.stringify({ id: entryId, title: "Index recovery report", type: "行业", status: "已发布",
      summary: "Enterprise software", companyIntro: "Industry evidence ".repeat(300), sourceIds: [] })]);
  await query("INSERT INTO wiki_jobs(id,job_type,status,payload) VALUES($1,'entry-search-index','queued',$2::jsonb)", [id, JSON.stringify({ entryId })]);
  const taskId = indexBudgetTargetTaskId("entry", entryId);
  let savedLedger, savedCheckpoint, previousLease;
  for (const [fault, expected] of [["after-distillation", { models: 1, embeddings: 0, writes: 0 }],
    ["after-embedding", { models: 0, embeddings: 1, writes: 0 }],
    ["after-index", { models: 0, embeddings: 0, writes: 1 }],
    ["", { models: 0, embeddings: 0, writes: 0 }]]) {
    const report = await runProcess({ target, schema, fault, workerFile: __filename, validate: parseIndexTarget });
    assert.deepEqual(report.counts, expected);
    const job = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`index-model-budget-v1:${taskId}`])).rows[0].data;
    assert.equal(ledger.calls.length, fault === "after-distillation" ? 1 : 2);
    assert.equal(ledger.calls[0].status, "reserved");
    assert.ok(ledger.calls.slice(1).every(call => call.status === "succeeded"));
    assert.equal(ledger.migrationReserve.usageUnknown, true);
    if (fault !== "after-distillation") {
      if (savedLedger) assert.deepEqual(ledger, savedLedger);
      else savedLedger = ledger;
    }
    if (fault) {
      assert.equal(job.status, "running");
      assert.notEqual(job.lease_id, previousLease);
      previousLease = job.lease_id;
      savedCheckpoint = job.checkpoint;
      await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    } else {
      assert.equal(job.status, "completed");
      assert.equal(report.result.reason, "unchanged");
      assert.deepEqual(job.checkpoint, savedCheckpoint);
    }
    const count = (await query("SELECT count(*)::int AS count FROM wiki_chunks WHERE document_id=$1", [`wiki-entry:${entryId}`])).rows[0].count;
    assert.equal(count, ["after-distillation", "after-embedding"].includes(fault) ? 0 : 1);
  }
}
async function worker(args) {
  const { target, schema, fault } = parseIndexTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const counts = { models: 0, embeddings: 0, writes: 0 };
  const barrier = async phase => { if (fault === phase) { process.send({ phase, counts }); await new Promise(() => {}); } };
  try {
    const jobs = createPostgresJobLeaseStore({ getPool: async () => pool, withClient, ensureSchema: async () => {}, mapJobRow: row => row });
    const job = await jobs.claimJob(id, { leaseId: randomUUID(), leaseDurationMs: 60000 });
    assert.ok(job);
    const repository = createPostgresIndexModelBudgetStore({ withClient,
      initializeStandaloneBudget: options => initializeStandaloneIndexBudget({ ...options,
        policy: { maxCalls: 2, maxTokens: 100000, maxDurationMs: 600000, outputTokenLimit: 512 } }) });
    const context = { jobId: id, executionLease: { jobId: id, leaseId: job.lease_id }, checkpointData: job.checkpoint,
      checkpoint: async patch => {
        const saved = await query(`UPDATE wiki_jobs SET checkpoint=COALESCE(checkpoint,'{}'::jsonb)||$2::jsonb
          WHERE id=$1 AND lease_id=$3 AND status='running' AND lease_expires_at>clock_timestamp()`, [id, JSON.stringify(patch), job.lease_id]);
        assert.equal(saved.rowCount, 1);
        const keys = Object.keys(patch || {});
        await barrier(keys.some(key => key.startsWith("structuredJson_")) ? "after-distillation" : "after-embedding");
        return { ok: true };
      } };
    const vectors = createPostgresVectorStore({ databaseUrl: "disposable", createPool: () => pool,
      createSchemaReadinessService: () => ({ check: async () => ({ ok: true }) }) });
    const embeddingService = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
      readEmbeddingConfig: () => ({ enabled: true, provider: "fixture", model: "index-fixture", endpoint: "https://fixture.invalid" }),
      fetchImpl: async () => { counts.embeddings++; return { ok: true, json: async () => ({ data: [{ embedding: [1, 0] }] }) }; } });
    const distiller = createEntrySearchDocumentDistillerService({
      getModelConfig: () => ({ apiKey: "fixture", model: "distillation-fixture", baseUrl: "https://fixture.invalid" }),
      signalWithTimeout: signal => ({ signal, clear() {} }),
      recordUsage: async () => {},
      fetchImpl: async () => {
        counts.models++;
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
          oneLinePositioning: "Enterprise software industry report",
          keyConclusions: ["Market adoption is expanding"]
        }) } }], usage: { total_tokens: 32 } }) };
      }
    });
    const entrySearchIndexService = createEntrySearchIndexService({ embeddingService,
      vectorStore: { ...vectors, reconcileDocument: async input => {
        const result = await vectors.reconcileDocument(input); assert.equal(result.ok, true, result.error);
        counts.writes++; await barrier("after-index"); return result;
      } }, readEntryById: async key => (await query("SELECT data FROM wiki_entries WHERE id=$1", [key])).rows[0]?.data,
      writeEntryRecord: async entry => { await query("UPDATE wiki_entries SET data=$2::jsonb WHERE id=$1", [entry.id, JSON.stringify(entry)]); return { ok: true }; },
      distillSearchDocument: (entry, executionContext) => distiller.distillSearchDocument(entry, executionContext),
      resolveDistillationIdentity: () => distiller.resolveIdentity()
    });
    const result = await runWorkerJob({ job: { id, type: "entry-search-index", payload: job.payload }, context,
      runtime: { indexModelBudgetContextService: createIndexModelBudgetContextService({ repository, createBudgetService: createModelCallBudgetService }), entrySearchIndexService } });
    assert.equal(result.ok, true, result.error);
    const saved = await withClient(client => finalizeJobWithClient(client, { id, type: job.job_type,
      leaseId: job.lease_id, status: "completed", result, outcome: "completed" }));
    assert.equal(saved.rowCount, 1);
    process.send({ phase: "completed", counts, result });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { verifyIndexRecovery, parseIndexTarget };
