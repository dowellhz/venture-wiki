"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { Pool } = require("pg");
const { createContentRelationService } = require("../../content-relation/content-relation-service.js");
const { createPostgresContentRelationRepository } = require("../../storage/postgres/content-relation/postgres-content-relation-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { writeStderr } = require("../../shared/cli-output.js");

function parseTarget(args) {
  const [host, port, schema, mode, fault] = args;
  if (args.length !== 5 || host !== "/tmp" || !/^\d+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^radar_fence_check_\d+$/.test(schema || "") || !["radar", "local"].includes(mode)
    || !["", "before-candidates", "after-candidates"].includes(fault)) throw new Error("Invalid disposable relation worker target");
  return { target: { host, port: +port, database: "postgres" }, schema, mode, fault };
}
function runProcess({ target, schema, mode, fault }) {
  const args = [target.host, String(target.port), schema, mode, fault];
  parseTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report, error, stderr = "";
    const timer = setTimeout(() => { error = new Error("Relation worker exceeded 30s deadline"); child.kill("SIGKILL"); }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", failure => { error = failure; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) {
        error = new Error("Unexpected relation worker barrier"); child.kill("SIGKILL"); return;
      }
      report = message;
      if (fault) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (error) return reject(error);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) return reject(new Error(`Relation worker failed: ${code}/${signal}: ${stderr}`));
      resolve(report);
    });
  });
}
function createFixture({ query, withClient, mode, fault = "", barrier }) {
  const id = `process-relation-${mode}`, businessId = `process-original-${mode}`;
  const entry = { id, title: `进程恢复${mode}`, type: "公司", status: "已发布", updatedAt: "2026-09-29T00:00:00.000Z",
    sourceIds: [], sections: { 产品: "公司提供 Alpha 产品。" }, ...(mode === "radar" ? { qualityProfile: "financing_radar" } : {}) };
  const store = { query, withClient, isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }),
    readEntryById: async entryId => (await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0]?.data,
    readEntriesByNames: async () => [] };
  const repository = createPostgresContentRelationRepository({ postgresWikiStore: store });
  let modelCalls = 0;
  const service = createContentRelationService({ postgresWikiStore: store,
    prepareRadarRelationBudget: createServerRadarModelBudgetRuntime(store).prepareRelation,
    repository: { ...repository, saveCandidates: async (...args) => {
      if (fault === "before-candidates") await barrier({ modelCalls });
      const saved = await repository.saveCandidates(...args);
      assert.equal(saved.ok, true, saved.error);
      if (fault === "after-candidates") await barrier({ modelCalls });
      return saved;
    } },
    config: { workerEnabled: true, aiExtractionEnabled: true,
      modelBudget: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000, outputTokenLimit: 512 } },
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    fetchImpl: async () => {
      modelCalls++;
      const ledger = await readLedger();
      assert.equal(ledger.calls.length, 1);
      assert.equal(ledger.calls[0].status, "reserved", "reservation must persist before transport");
      return { ok: true, json: async () => ({ usage: { total_tokens: 100 }, choices: [{ message: { content: JSON.stringify({ relations: [{
        predicate: "company_offers_product", objectLabel: "Alpha", section: "产品", quote: entry.sections.产品,
        confidence: 0.99, reason: "原文" }] }) } }] }) };
    }
  });
  const readTask = async () => (await query("SELECT * FROM content_relation_projection_tasks WHERE owner_id=$1 AND projector_key='ai_relation_extraction_v1'", [id])).rows[0];
  async function readLedger() {
    return mode === "radar" ? (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${businessId}`])).rows[0].data
      : (await readTask()).data.localModelBudget;
  }
  async function seed() {
    await query(`INSERT INTO wiki_entries (id,entry_type,status,content_hash,updated_at,data)
      VALUES ($1,'公司','已发布','process-input',$2,$3::jsonb)`, [id, entry.updatedAt, JSON.stringify(entry)]);
    if (mode === "radar") {
      await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,workflow_outcome)
        VALUES ($1,$2::jsonb,'published')`, [id, JSON.stringify({ autoIngestEntryId: id, autoIngestTaskId: businessId })]);
      await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
        VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`,
      [`radar-model-budget-v1:${businessId}`, id, JSON.stringify({ version: 1, taskId: businessId,
        limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, startedAt: Date.now(), calls: [], requestOutputTokenLimit: 512 })]);
    }
    assert.equal((await service.extractEntry(id)).queued, true);
  }
  return { entry, service, seed, readTask, readLedger, modelCalls: () => modelCalls,
    readBody: () => store.readEntryById(id),
    candidateCount: async () => (await query("SELECT count(*)::int AS n FROM content_relation_candidates WHERE owner_id=$1", [id])).rows[0].n,
    expire: async () => query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [(await readTask()).id]) };
}
async function verifyRelationProcessRecovery(deps) {
  for (const mode of ["radar", "local"]) {
    const f = createFixture({ ...deps, mode });
    await f.seed();
    const original = await f.readTask();
    const first = await runProcess({ ...deps, mode, fault: "before-candidates" });
    assert.equal(first.modelCalls, 1);
    const interrupted = await f.readTask();
    assert.equal(interrupted.status, "running");
    assert.equal(interrupted.attempts, 1);
    assert.equal(interrupted.data.modelCheckpointRevision, 1);
    assert.equal(await f.candidateCount(), 0);
    const ledger = await f.readLedger();
    assert.equal(ledger.calls[0].status, "succeeded");
    assert.deepEqual(await f.readBody(), f.entry);
    // Only accelerate the disposable lease after the parent has observed the child's SIGKILL exit.
    await f.expire();
    const second = await runProcess({ ...deps, mode, fault: "after-candidates" });
    assert.equal(second.modelCalls, 0);
    assert.equal(await f.candidateCount(), 1);
    const partial = await f.readTask();
    assert.equal(partial.status, "running");
    assert.equal(partial.attempts, 2);
    assert.notEqual(partial.data.executionId, interrupted.data.executionId);
    await f.expire();
    const third = await runProcess({ ...deps, mode, fault: "" });
    assert.equal(third.modelCalls, 0);
    assert.equal(third.summary.completed, 1);
    const completed = await f.readTask();
    assert.equal(completed.id, original.id);
    assert.equal(completed.status, "completed");
    assert.equal(completed.attempts, 3);
    assert.equal(completed.data.modelCheckpointRevision, 1);
    assert.deepEqual(completed.data.modelCheckpoints, interrupted.data.modelCheckpoints);
    assert.deepEqual(await f.readLedger(), ledger);
    assert.equal(await f.candidateCount(), 1);
    assert.deepEqual(await f.readBody(), f.entry);
    assert.equal((await f.service.extractEntry(f.entry.id)).deduplicated, true);
  }
}
async function worker(args) {
  const { target, schema, mode, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public` });
  const query = pool.query.bind(pool);
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  try {
    const f = createFixture({ query, withClient, mode, fault, barrier: async counts => {
      process.send({ phase: fault, ...counts });
      await new Promise(() => {});
    } });
    const summary = await f.service.runWorkerOnce({ limit: 1 });
    assert.equal(summary.completed, 1, JSON.stringify(summary));
    process.send({ phase: "completed", modelCalls: f.modelCalls(), summary });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { parseTarget, verifyRelationProcessRecovery };
