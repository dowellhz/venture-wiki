"use strict";
const assert = require("node:assert/strict");
const { radarScanTaskId } = require("../../shared/radar-scan-identity.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { createFinancingCandidateDiscoveryService } = require("../../radar-company/financing-candidate-discovery-service.js");
const { createStructuredJsonModelService } = require("../../ai/structured-json-model-service.js");
const { createFinancingCandidateSemanticNormalizationAiService } = require("../../radar-company/financing-candidate-semantic-normalization-ai-service.js");
async function verifyDiscoveryModelArtifacts({ pool, query, workerInjection = false }) {
  const candidateKey = workerInjection ? "semantic-worker-candidate" : "semantic-model-candidate";
  const taskId = resolveFinancingIngestTaskIdentity({ storageKey: candidateKey }).taskId;
  const candidate = { storageKey: candidateKey, autoIngestTaskId: taskId, companyName: "星河智能",
    sourceTitle: "星河智能完成融资", sourceText: "星河智能完成融资" };
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version,lease_id,lease_expires_at,work_checkpoint)
    VALUES($1,$2,1,'first',clock_timestamp()+interval '5 minutes','{"purpose":"normalize_semantics"}')`, [candidateKey, JSON.stringify(candidate)]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
    VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, candidateKey,
    JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }) };
  let calls = 0;
  const response = { financingSubjectConfirmed: true, companyName: candidate.companyName,
    companyNameEvidenceQuote: candidate.sourceText, confidence: 0.99 };
  const createDiscovery = () => {
    const semantic = createFinancingCandidateSemanticNormalizationAiService({ structuredModelService: createStructuredJsonModelService({
      getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
      signalWithTimeout: signal => ({ signal, clear() {} }), readRuntimeEnv: () => "", recordUsage: async () => {},
      fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 },
        choices: [{ message: { content: JSON.stringify(response) } }] }) }; }
    }) });
    return createFinancingCandidateDiscoveryService({ appendAuditEvent: async () => {},
      ...(workerInjection ? { isSemanticModelConfigured: () => true, callSemanticModel: async (candidate, config, context) => {
        const result = await semantic.normalizeCandidate(candidate, { ...context, timeoutMs: config.timeoutMs });
        if (!result.ok) throw new Error(String(result.error));
        return result.value;
      } } : {}),
      fetch: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 },
        content: [{ type: "text", text: JSON.stringify(response) }] }) }; }
    });
  };
  const config = { extractionApiKey: "fixture", extractionBaseUrl: "https://fixture.invalid", extractionModel: "fixture", aiSemanticNormalizationMaxAttempts: 1 };
  const claim = (version, leaseId) => ({ candidate, work: { candidateKey, version, leaseId } });
  const first = await createServerRadarModelBudgetRuntime(store).prepareCandidate(claim(1, "first"));
  assert.equal(first.ok, true, first.error);
  assert.equal(first.context.checkpoint, undefined, "no synthetic manifest callback");
  const result = await createDiscovery().normalizePendingCandidateSemantics(candidate, config, first.context);
  assert.equal(result.semanticNormalization.status, "confirmed");
  assert.equal(calls, 1);
  const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  assert.equal(ledger.calls.length, 1);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifact_bindings WHERE task_id=$1", [taskId])).rows[0].count, 1);
  // Candidate result was never released/persisted. Recreate services under a replacement lease.
  await query("UPDATE wiki_financing_radar_candidates SET version=2,lease_id='replacement' WHERE candidate_key=$1", [candidateKey]);
  const stale = await createDiscovery().normalizePendingCandidateSemantics(candidate, config, first.context);
  assert.equal(stale.semanticNormalization.status, "pending");
  assert.equal(calls, 1, "stale owner lookup must not cause a fresh request");
  const replacement = await createServerRadarModelBudgetRuntime(store).prepareCandidate(claim(2, "replacement"));
  assert.equal(replacement.ok, true, replacement.error);
  const resumed = await createDiscovery().normalizePendingCandidateSemantics(candidate, config, replacement.context);
  assert.equal(resumed.semanticNormalization.status, "confirmed");
  assert.equal(calls, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data, ledger);
  if (workerInjection) return;
  const scanId = "discovery-model-scan", scanTask = radarScanTaskId(scanId);
  await query("INSERT INTO wiki_jobs(id,job_type,status,lease_id,lease_expires_at) VALUES($1,'financing-radar-scan','running','scan-lease',clock_timestamp()+interval '5 minutes')", [scanId]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
    VALUES($1,'radar-model-budget-v1','radar_scan',$2,'running',$3,1)`, [`radar-model-budget-v1:${scanTask}`, scanId,
    JSON.stringify({ version: 1, taskId: scanTask, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
  let scanCalls = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const prepared = await createServerRadarModelBudgetRuntime(store).prepareScan({ id: scanId, leaseId: "scan-lease" });
    assert.equal(prepared.ok, true, prepared.error);
    assert.equal(prepared.context.radarBusinessTaskId, scanTask);
    const discovery = createFinancingCandidateDiscoveryService({ appendAuditEvent: async () => {},
      getCrawlerRuntime: async () => ({ crawlerService: { fetchConfiguredSearchInfo: async () => ({ pages: [{
        url: "https://source.invalid", title: "融资资料", rawText: "星河智能融资资料。".repeat(80)
      }] }) } }),
      fetch: async () => { scanCalls++; return { ok: true, json: async () => ({ usage: { total_tokens: 10 }, content: [{ type: "text", text: "[]" }] }) }; }
    });
    const scan = await discovery.discoverFinancingScan({ ...config, configuredSearchEnabled: true }, prepared.context);
    assert.equal(scan.ok, true, JSON.stringify(scan.failures));
    assert.equal(scan.outcome, "empty");
  }
  assert.equal(scanCalls, 1, "raw extraction replays even without a saved whole-scan result");
  assert.equal((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${scanTask}`])).rows[0].data.calls.length, 1);

}
module.exports = { verifyDiscoveryModelArtifacts };
