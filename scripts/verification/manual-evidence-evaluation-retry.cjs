"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createPostgresRadarStore } = require("../../storage/postgres/postgres-radar-store.js");
const { buildManualEvidenceStatus } = require("../../radar-company/manual-evidence-status.js");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerManualEvidenceRuntime } = require("../../server/server-manual-evidence-runtime.js");
const { createManualEvidenceRecoveryService } = require("../../radar-company/manual-evidence-recovery-service.js");
const { createManualEvidenceUrlService } = require("../../radar-company/manual-evidence-url-service.js");
const { createManualEvidenceAiEvaluator } = require("../../radar-company/manual-evidence-ai-evaluator.js");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
async function verifyManualEvidenceEvaluationRetry({ pool, query, maxCalls = 2 }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manual-evaluation-retry-"));
  try {
    const sourceDir = path.join(root, "financing-radar-sources"), key = `manual-evaluation-retry-${maxCalls}`;
    const taskId = resolveFinancingIngestTaskIdentity({ storageKey: key }).taskId;
    await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [key,
      JSON.stringify({ id: key, storageKey: key, autoIngestTaskId: taskId, companyName: "星河", autoIngestJobId: "" })]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
      VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, key,
      JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
    const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
    const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: candidate => candidate.storageKey, dateOrNull: value => value });
    const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }),
      readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
      listManualEvidenceRecoveryCandidates: async options => (await work.listManualEvidenceRecoveryCandidates(options)).filter(row => row.candidateId === key),
      checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork, checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork,
      releaseFinancingRadarCandidateWork: work.releaseCandidateWork };
    let fetches = 0, models = 0;
    const service = createManualEvidenceUrlService({ sourceDir, crawlerService: { fetchPublicPage: async url => {
      fetches++; return { url, title: "来源", text: "星河融资来源正文 ".repeat(30) };
    } }, evidenceEvaluator: createManualEvidenceAiEvaluator({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
      recordUsage: async () => {}, fetchImpl: async () => {
        models++;
        if (models === 1) return { ok: false, status: 503, text: async () => "fixture unavailable" };
        return { ok: true, json: async () => ({ usage: { total_tokens: 20 }, choices: [{ message: { content: '{"companyMatch":true}' } }] }) };
      } }) });
    const runtime = createServerManualEvidenceRuntime(store), config = { manualEvidenceEvaluationMaxAttempts: 1 };
    const failed = await runtime.run(key, (candidate, context) => service.supplementCandidateEvidence(candidate, { urls: ["https://source.test/"] }, config, context));
    assert.equal(failed.ok, true); assert.equal(failed.evaluation.status, "failed");
    assert.equal(failed.receipt.outcome, "saved_evaluation_failed");
    const waiting = (await query("SELECT data,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(waiting.work_checkpoint.manualEvidence.stage, "waiting");
    assert.match(waiting.work_checkpoint.manualEvidence.error, /503/);
    const sourceStore = createFinancingCandidateSourceStore({ sourceDir });
    assert.match(await sourceStore.readRadarCandidateSourceSnapshot(waiting.data.sourceTextSnapshot), /星河/);
    const recovered = await createManualEvidenceRecoveryService({ store, workService: createServerManualEvidenceRuntime(store),
      supplement: service.supplementCandidateEvidence, reevaluate: service.reevaluateCandidateEvidence }).consumePending(config);
    assert.equal(recovered.consumed, true, recovered.error);
    assert.equal(recovered.result.evaluation.status, maxCalls === 2 ? "succeeded" : "failed", recovered.result.error);
    assert.equal(fetches, 1); assert.equal(models, maxCalls);
    const final = (await query("SELECT data,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(final.work_checkpoint.manualEvidence.stage, maxCalls === 2 ? "evaluated" : "waiting");
    assert.equal(final.data.manualEvidenceBudgetTaskId, taskId);
    const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
    assert.equal(ledger.calls.length, maxCalls);
    assert.equal(ledger.limits.maxCalls, maxCalls);
    // The status endpoint must project authoritative work columns, even when JSON display metadata is stale.
    await query("UPDATE wiki_financing_radar_candidates SET data=jsonb_set(data,'{workflowWork,checkpoint}','{}'::jsonb) WHERE candidate_key=$1", [key]);
    const statusStore = createPostgresRadarStore({ query, withClient, getPool: async () => pool,
      ensureSchema: async () => {}, readAppStateValues: async () => ({}) });
    const statusState = await statusStore.readFinancingRadarStatusState({ candidateLimit: 500 });
    const visible = statusState.financingRadar.candidates.find(candidate => candidate.id === key);
    assert.ok(visible);
    assert.equal(visible.workflowWork.checkpoint.manualEvidence.stage, maxCalls === 2 ? "evaluated" : "waiting");
    assert.equal(buildManualEvidenceStatus(visible, { enabled: true }).state, maxCalls === 2 ? "insufficient" : "budget-exhausted");
    assert.equal((await work.listManualEvidenceRecoveryCandidates()).some(row => row.candidateId === key), false);
    if (maxCalls === 1) {
      assert.equal(final.work_checkpoint.manualEvidenceRecovery.blocked, true);
      const before = structuredClone(final.work_checkpoint);
      await query(`UPDATE wiki_financing_radar_candidates SET work_checkpoint=jsonb_set(
        work_checkpoint,'{manualEvidenceRecovery,nextAttemptAt}','0'::jsonb) WHERE candidate_key=$1`, [key]);
      const blocked = await createManualEvidenceRecoveryService({ store, workService: createServerManualEvidenceRuntime(store),
        supplement: async () => assert.fail("exhausted request must not execute") }).consumePending(config);
      assert.equal(blocked.consumed, false);
      const after = (await query("SELECT work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].work_checkpoint;
      assert.equal(after.manualEvidenceRecovery.attempts, before.manualEvidenceRecovery.attempts);
      assert.deepEqual(after.manualEvidenceTimeBudget, before.manualEvidenceTimeBudget);
      assert.deepEqual(after.manualEvidenceProgress, before.manualEvidenceProgress);
    }
    if (maxCalls === 2) {
      // A fresh interrupted request on the successful candidate exercises shutdown without unblocking exhausted work.
      const interrupted = await runtime.run(key, async (_candidate, context) => {
        await context.persistReevaluationRequest();
        throw new Error("fixture interrupted reevaluation");
      });
      assert.equal(interrupted.ok, false);
      await query(`UPDATE wiki_financing_radar_candidates SET work_checkpoint=jsonb_set(
        work_checkpoint,'{manualEvidenceRecovery,nextAttemptAt}','0'::jsonb) WHERE candidate_key=$1`, [key]);
      let started;
      const entered = new Promise(resolve => { started = resolve; });
      const stoppingRecovery = createManualEvidenceRecoveryService({ store, workService: createServerManualEvidenceRuntime(store),
        reevaluate: async (_candidate, _config, context) => {
          started();
          await new Promise((_resolve, reject) => context.signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("shutdown"), { name: "AbortError" })), { once: true }));
        } });
      const pending = stoppingRecovery.consumePending(config);
      await entered; await stoppingRecovery.stop();
      assert.equal((await pending).result.ok, false);
      const stopped = (await query("SELECT data,lease_id,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
      assert.equal(stopped.lease_id, ""); assert.equal(stopped.work_checkpoint.manualEvidence.stage, "waiting");
      assert.deepEqual(stopped.data.sourceTextSnapshot, final.data.sourceTextSnapshot);
      assert.equal((await stoppingRecovery.consumePending(config)).consumed, false);
      assert.equal(models, maxCalls);
      let enteredLease, cancellation;
      const leased = new Promise(resolve => { enteredLease = resolve; });
      const losingLease = createServerManualEvidenceRuntime(store).run(key, async (_candidate, context) => {
        enteredLease();
        await new Promise((_resolve, reject) => context.signal.addEventListener("abort", () => {
          cancellation = context.signal.reason; reject(context.signal.reason);
        }, { once: true }));
      }, { signal: AbortSignal.timeout(10000) });
      await leased;
      await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE candidate_key=$1", [key]);
      const refused = await losingLease;
      assert.equal(cancellation.code, "RADAR_CANDIDATE_LEASE_LOST");
      assert.equal(refused.ok, false);
      assert.equal(refused.code, "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED");
      const retained = (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].data;
      assert.deepEqual(retained.sourceTextSnapshot, final.data.sourceTextSnapshot);
      assert.equal(models, maxCalls);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
module.exports = { verifyManualEvidenceEvaluationRetry };
