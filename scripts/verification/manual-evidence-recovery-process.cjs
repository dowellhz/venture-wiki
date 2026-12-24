"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");
const { parseTarget, runProcess } = require("./rag-recovery-process.cjs");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerManualEvidenceRuntime } = require("../../server/server-manual-evidence-runtime.js");
const { createManualEvidenceRecoveryService } = require("../../radar-company/manual-evidence-recovery-service.js");
const { createManualEvidenceUrlService } = require("../../radar-company/manual-evidence-url-service.js");
const { createManualEvidenceAiEvaluator } = require("../../radar-company/manual-evidence-ai-evaluator.js");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
const { writeStderr } = require("../../shared/cli-output.js");
const key = "manual-evidence-process";
function parseEvidenceTarget(args) {
  const fault = args[3];
  if (args.length !== 4 || !["second-url", "before-release", ""].includes(fault)) throw new Error("Invalid evidence recovery barrier");
  return { ...parseTarget([...args.slice(0, 3), ""]), fault };
}
function sourceDirectory(schema) { return path.join(os.tmpdir(), `${schema}-evidence`, "financing-radar-sources"); }
async function verifyManualEvidenceProcess({ query, target, schema, pool }) {
  parseEvidenceTarget([target.host, String(target.port), schema, ""]);
  const sourceDir = sourceDirectory(schema);
  await fs.mkdir(sourceDir, { recursive: true });
  try {
    const taskId = resolveFinancingIngestTaskIdentity({ storageKey: key }).taskId;
    await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [key,
      JSON.stringify({ id: key, storageKey: key, autoIngestTaskId: taskId, companyName: "星河", autoIngestJobId: "" })]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
      VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, key,
      JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
    let previousLease, firstSnapshot, paidLedger, chargedMs = 0;
    const sourceStore = createFinancingCandidateSourceStore({ sourceDir });
    const repository = createPostgresFinancingRadarWorkRepository({ withClient: run => run(pool) });
    for (const [fault, expected] of [["second-url", { fetches: 2, models: 0 }], ["before-release", { fetches: 1, models: 1 }], ["", { fetches: 0, models: 0 }]]) {
      const report = await runProcess({ target, schema, fault, workerFile: __filename, validate: parseEvidenceTarget });
      assert.deepEqual(report.counts, expected);
      const row = (await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
      assert.equal(row.data.autoIngestTaskId, taskId);
      assert.ok(row.work_checkpoint.manualEvidenceTimeBudget.chargedMs >= chargedMs);
      chargedMs = row.work_checkpoint.manualEvidenceTimeBudget.chargedMs;
      if (!fault) assert.ok(row.work_checkpoint.manualEvidenceTimeBudget.uncertainMs >= 2 * 5 * 60 * 1000);
      const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
      assert.equal(ledger.calls.length, fault === "second-url" ? 0 : 1);
      if (fault === "second-url") {
        firstSnapshot = row.data.sourceTextSnapshot;
        assert.equal(row.work_checkpoint.manualEvidenceProgress.completed.length, 1);
        assert.equal(row.work_checkpoint.manualEvidenceProgress.fetchBudget.attempts.length, 2);
      } else {
        assert.equal(row.work_checkpoint.manualEvidenceProgress.completed.length, 2);
        assert.equal(row.work_checkpoint.manualEvidenceProgress.fetchBudget.attempts.length, 3);
        if (paidLedger) assert.deepEqual(ledger, paidLedger);
        paidLedger = ledger;
      }
      assert.match(await sourceStore.readRadarCandidateSourceSnapshot(firstSnapshot), /one\.test/);
      if (fault) {
        assert.equal(row.data.manualEvidenceReceipt, undefined);
        assert.ok(row.lease_id); assert.notEqual(row.lease_id, previousLease); previousLease = row.lease_id;
        assert.equal((await repository.listManualEvidenceRecoveryCandidates()).some(item => item.candidateId === key), false);
        // Emulate passage of lease/retreat time; counts, artifacts and ownership are not reset.
        await query(`UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()-interval '1 second',
          work_checkpoint=CASE WHEN work_checkpoint ? 'manualEvidenceRecovery'
            THEN jsonb_set(work_checkpoint,'{manualEvidenceRecovery,nextAttemptAt}','0'::jsonb) ELSE work_checkpoint END
          WHERE candidate_key=$1`, [key]);
      } else {
        assert.equal(row.lease_id, "");
        assert.equal(row.work_checkpoint.manualEvidence.stage, "evaluated");
        assert.equal(row.work_checkpoint.manualEvidenceRecovery.attempts, 2);
        assert.equal(report.result.ok, true);
        assert.deepEqual(report.result.receipt, row.data.manualEvidenceReceipt);
        assert.deepEqual(row.work_checkpoint.manualEvidence.receipt, row.data.manualEvidenceReceipt);
        assert.equal(row.data.manualEvidenceReceipt.taskId, taskId);
        assert.equal(row.data.manualEvidenceReceipt.mode, "supplement");
        assert.deepEqual(row.data.manualEvidenceReceipt.sourceSnapshot, row.data.sourceTextSnapshot);
        assert.equal((await repository.listManualEvidenceRecoveryCandidates()).some(item => item.candidateId === key), false);
      }
    }
  } finally { await fs.rm(path.dirname(sourceDir), { recursive: true, force: true }); }
}
async function worker(args) {
  const { target, schema, fault } = parseEvidenceTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const counts = { fetches: 0, models: 0 };
  const barrier = async phase => { if (fault === phase) { process.send({ phase, counts }); await new Promise(() => {}); } };
  try {
    const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: candidate => candidate.storageKey, dateOrNull: value => value });
    const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }),
      readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
      listManualEvidenceRecoveryCandidates: async options => (await work.listManualEvidenceRecoveryCandidates(options)).filter(row => row.candidateId === key),
      checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork, checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork,
      releaseFinancingRadarCandidateWork: async (...input) => { await barrier("before-release"); return work.releaseCandidateWork(...input); } };
    const service = createManualEvidenceUrlService({ sourceDir: sourceDirectory(schema), crawlerService: { fetchPublicPage: async url => {
      counts.fetches++;
      if (url.includes("two")) await barrier("second-url");
      return { url, title: "融资来源", text: `星河来源正文 ${url} `.repeat(20) };
    } }, evidenceEvaluator: createManualEvidenceAiEvaluator({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
      recordUsage: async () => {}, fetchImpl: async () => { counts.models++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 },
        choices: [{ message: { content: '{"companyMatch":true}' } }] }) }; } }) });
    const runtime = createServerManualEvidenceRuntime(store);
    let result;
    if (fault === "second-url") result = await runtime.run(key, (candidate, context) => service.supplementCandidateEvidence(candidate,
      { urls: ["https://one.test", "https://two.test"] }, {}, context));
    else {
      const recovery = createManualEvidenceRecoveryService({ store, workService: runtime,
        supplement: service.supplementCandidateEvidence, reevaluate: service.reevaluateCandidateEvidence });
      const consumed = await recovery.consumePending();
      assert.equal(consumed.consumed, true, consumed.error); result = consumed.result;
    }
    assert.equal(result.ok, true, result.error);
    process.send({ phase: "completed", counts, result });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { verifyManualEvidenceProcess, parseEvidenceTarget };
