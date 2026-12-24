"use strict";
const { verifyEvidenceHttpDisconnect } = require("./manual-evidence-http-disconnect.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createManualEvidenceRecoveryService } = require("../../radar-company/manual-evidence-recovery-service.js");
const { createServerManualEvidenceRuntime } = require("../../server/server-manual-evidence-runtime.js");
const { createManualEvidenceAiEvaluator } = require("../../radar-company/manual-evidence-ai-evaluator.js");
const { createManualEvidenceUrlService } = require("../../radar-company/manual-evidence-url-service.js");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
async function verifyManualEvidenceFetch({ pool, query, late = false }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manual-evidence-fetch-"));
  try {
    const sourceDir = path.join(root, "data", "financing-radar-sources"), key = late ? "manual-evidence-late-fetch" : "manual-evidence-fetch";
    const taskId = resolveFinancingIngestTaskIdentity({ storageKey: key }).taskId;
    const candidate = { id: key, storageKey: key, autoIngestTaskId: taskId, companyName: "星河", autoIngestJobId: "" };
    await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [key, JSON.stringify(candidate)]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
      VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, key,
      JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
    const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
    const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: candidate => candidate.storageKey, dateOrNull: value => value });
    const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }),
      readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
      listManualEvidenceRecoveryCandidates: work.listManualEvidenceRecoveryCandidates,
      checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork, checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork,
      releaseFinancingRadarCandidateWork: work.releaseCandidateWork };
    const fetched = []; let models = 0;
    const fetchPage = async (url, options, disconnect, interrupted = false) => {
      fetched.push(url);
      if (interrupted && url.includes("two")) {
        if (late) await disconnect(options.signal);
        else throw Object.assign(new Error("injected interruption"), { name: "AbortError" });
      }
      return { url, title: "融资来源", text: `星河来源正文 ${url} `.repeat(20) };
    };
    const service = interrupted => createManualEvidenceUrlService({ sourceDir,
      crawlerService: { fetchPublicPage: (url, options) => fetchPage(url, options, null, interrupted) }, evidenceEvaluator: createManualEvidenceAiEvaluator({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
        recordUsage: async () => {}, fetchImpl: async () => { models++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 },
          choices: [{ message: { content: '{"companyMatch":true}' } }] }) }; } }) });
    const input = { urls: ["https://one.test", "https://two.test"] };
    const execute = interrupted => late ? verifyEvidenceHttpDisconnect({ rootDir: root, store, candidateId: key, input,
      fetchPage: (url, options, disconnect) => fetchPage(url, options, disconnect, true) })
      : createServerManualEvidenceRuntime(store).run(key, (candidate, context) => service(interrupted).supplementCandidateEvidence(candidate, input, {}, context));
    assert.equal((await execute(true)).ok, false); assert.equal(models, 0);
    const first = (await query("SELECT data,lease_id,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(first.work_checkpoint.manualEvidenceProgress.completed.length, late ? 2 : 1);
    if (late) {
      assert.equal(first.lease_id, "");
      assert.equal(first.work_checkpoint.manualEvidence.stage, "waiting");
      assert.equal(first.work_checkpoint.manualEvidence.code, "HTTP_REQUEST_DISCONNECTED");
      assert.equal(first.work_checkpoint.manualEvidence.retentionWarning, undefined);
    }
    assert.deepEqual(first.work_checkpoint.manualEvidenceProgress.fetchBudget.attempts, ["https://one.test/", "https://two.test/"]);
    const sourceStore = createFinancingCandidateSourceStore({ sourceDir });
    assert.match(await sourceStore.readRadarCandidateSourceSnapshot(first.data.sourceTextSnapshot), /one\.test/);
    const recovery = createManualEvidenceRecoveryService({ store, workService: createServerManualEvidenceRuntime(store),
      supplement: service(false).supplementCandidateEvidence, reevaluate: service(false).reevaluateCandidateEvidence });
    await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,work_checkpoint)
      SELECT 'manual-evidence-blocker-' || lpad(n::text,3,'0'), jsonb_build_object('id','blocked-'||n),
        '{"manualEvidenceProgress":{"fetchBudget":{"version":1,"attempts":[]},"urls":[]}}'::jsonb
      FROM generate_series(1,101) n`);
    await query("INSERT INTO wiki_jobs(id,job_type,status,payload) VALUES('manual-evidence-active-job','ingest','running','{}') ON CONFLICT(id) DO NOTHING");
    await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,work_checkpoint)
      VALUES('manual-evidence-active', '{"id":"active-evidence","autoIngestJobId":"manual-evidence-active-job"}', $1)`, [JSON.stringify(first.work_checkpoint)]);
    assert.equal((await work.listManualEvidenceRecoveryCandidates()).some(row => row.candidateId === "active-evidence"), false);
    const consumed = await recovery.consumePending();
    await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key LIKE 'manual-evidence-blocker-%' OR candidate_key='manual-evidence-active'");
    assert.equal(consumed.consumed, true, consumed.error);
    const resumed = consumed.result;
    assert.equal(resumed.ok, true, resumed.error); assert.equal(models, 1);
    assert.deepEqual(fetched, late ? ["https://one.test/", "https://two.test/"] : ["https://one.test/", "https://two.test/", "https://two.test/"]);
    const final = (await query("SELECT data,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(final.work_checkpoint.manualEvidenceProgress.completed.length, 2);
    assert.equal(final.work_checkpoint.manualEvidenceTimeBudget.limitMs, first.work_checkpoint.manualEvidenceTimeBudget.limitMs);
    assert.ok(final.work_checkpoint.manualEvidenceTimeBudget.chargedMs >= first.work_checkpoint.manualEvidenceTimeBudget.chargedMs);
    assert.deepEqual(final.work_checkpoint.manualEvidenceProgress.fetchBudget.attempts, fetched);
    assert.equal(final.work_checkpoint.manualEvidence.stage, "evaluated");
    assert.equal(final.work_checkpoint.manualEvidenceRecovery.attempts, 1);
    assert.equal((await recovery.consumePending()).consumed, false);
    assert.equal(final.data.manualEvidenceBudgetTaskId, taskId);
    assert.deepEqual(resumed.receipt, final.data.manualEvidenceReceipt);
    assert.equal(resumed.receipt.mode, "supplement");
    assert.match(await sourceStore.readRadarCandidateSourceSnapshot(first.data.sourceTextSnapshot), /one\.test/);
    assert.match(await sourceStore.readRadarCandidateSourceSnapshot(final.data.sourceTextSnapshot), /two\.test/);
    const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
    assert.equal(ledger.calls.length, 1);
    const interruptedReevaluation = await createServerManualEvidenceRuntime(store).run(key, async (_candidate, context) => {
      await context.persistReevaluationRequest();
      throw Object.assign(new Error("interrupted before reading sources"), { name: "AbortError" });
    });
    assert.equal(interruptedReevaluation.ok, false);
    // Emulate elapsed backoff; remove the URL manifest to prove independent reevaluation discovery.
    await query(`UPDATE wiki_financing_radar_candidates SET work_checkpoint = jsonb_set(
      work_checkpoint - 'manualEvidenceProgress', '{manualEvidenceRecovery,nextAttemptAt}', '0'::jsonb)
      WHERE candidate_key=$1`, [key]);
    const reevaluated = await recovery.consumePending();
    assert.equal(reevaluated.consumed, true, reevaluated.error);
    assert.equal(reevaluated.result.ok, true, reevaluated.result.error);
    assert.equal(models, 1); assert.equal(fetched.length, late ? 2 : 3);
    const completed = (await query("SELECT work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].work_checkpoint;
    assert.equal(completed.manualEvidenceRequest.mode, "reevaluate");
    assert.equal(reevaluated.result.receipt.mode, "reevaluate");
    assert.notEqual(reevaluated.result.receipt.id, resumed.receipt.id);
    assert.equal(completed.manualEvidenceRecovery.attempts, 2);
    assert.equal(completed.manualEvidence.stage, "evaluated");
    assert.equal(completed.manualEvidenceTimeBudget.limitMs, first.work_checkpoint.manualEvidenceTimeBudget.limitMs);
    await query(`UPDATE wiki_financing_radar_candidates SET work_checkpoint=jsonb_set(work_checkpoint,
      '{manualEvidenceTimeBudget,limitMs}', to_jsonb((work_checkpoint #>> '{manualEvidenceTimeBudget,chargedMs}')::bigint)) WHERE candidate_key=$1`, [key]);
    const exhausted = await createServerManualEvidenceRuntime(store).run(key, async () => assert.fail("no work after active time budget exhausted"));
    assert.equal(exhausted.code, "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED");
    const retained = (await query("SELECT data,work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.deepEqual(retained.data.sourceTextSnapshot, reevaluated.result.candidate.sourceTextSnapshot);
    assert.equal(retained.work_checkpoint.manualEvidenceRecovery.blocked, true);
    assert.equal((await work.listManualEvidenceRecoveryCandidates()).some(row => row.candidateId === key), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
module.exports = { verifyManualEvidenceFetch };
