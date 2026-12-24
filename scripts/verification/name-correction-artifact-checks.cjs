"use strict";
const assert = require("node:assert/strict");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { createStructuredJsonModelService } = require("../../ai/structured-json-model-service.js");
const { createFinancingCandidateNameCorrectionAiService } = require("../../radar-company/financing-candidate-name-correction-ai-service.js");
async function verifyNameCorrectionArtifacts({ pool, query }) {
  const candidateKey = "name-correction-artifact";
  const taskId = resolveFinancingIngestTaskIdentity({ storageKey: candidateKey }).taskId;
  const candidate = { storageKey: candidateKey, autoIngestTaskId: taskId, companyName: "眺月科技已经", sourceTitle: "眺月科技已经完成天使轮融资" };
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version,lease_id,lease_expires_at,work_checkpoint)
    VALUES($1,$2,1,'first',clock_timestamp()+interval '5 minutes','{"purpose":"correct_name"}')`, [candidateKey, JSON.stringify(candidate)]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
    VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, candidateKey,
    JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }) };
  const config = { apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" };
  let calls = 0;
  const createService = () => createFinancingCandidateNameCorrectionAiService({ structuredModelService: createStructuredJsonModelService({
    getModelConfig: () => config, signalWithTimeout: signal => ({ signal, clear() {} }), readRuntimeEnv: () => "",
    recordUsage: async () => { throw new Error("fixture usage recording unavailable"); },
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 }, choices: [{ message: { content: JSON.stringify({
      decision: "correct", canonicalName: "眺月科技", confidence: 0.99, evidence: [{ field: "sourceTitle", quote: candidate.sourceTitle }]
    }) } }] }) }; }
  }) });
  const prepare = (version, leaseId) => createServerRadarModelBudgetRuntime(store).prepareCandidate({ candidate, work: { candidateKey, version, leaseId } });
  const first = await prepare(1, "first");
  assert.equal(first.ok, true, first.error);
  const generated = await createService().correctCandidateName(candidate, first.context);
  assert.equal(generated.ok, true, generated.error);
  assert.equal(generated.canonicalName, "眺月科技");
  assert.equal(generated.modelCallWarnings[0].code, "MODEL_USAGE_RECORD_FAILED");
  const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  // Final candidate correction was not saved. A new lease must reuse the durable model result.
  await query("UPDATE wiki_financing_radar_candidates SET version=2,lease_id='replacement' WHERE candidate_key=$1", [candidateKey]);
  config.apiKey = "";
  const next = await prepare(2, "replacement");
  assert.equal(next.ok, true, next.error);
  const restored = await createService().correctCandidateName(candidate, next.context);
  assert.equal(restored.ok, true, restored.error);
  const { modelCallWarnings: _generatedWarnings, ...generatedResult } = generated;
  const { modelCallWarnings: _restoredWarnings, ...restoredResult } = restored;
  assert.deepEqual(restoredResult, generatedResult);
  assert.equal(calls, 1);
  assert.equal(ledger.calls.length, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data, ledger);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifact_bindings WHERE task_id=$1", [taskId])).rows[0].count, 1);
}
module.exports = { verifyNameCorrectionArtifacts };
