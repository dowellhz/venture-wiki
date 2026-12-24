"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");
const { parseTarget, runProcess } = require("./rag-recovery-process.cjs");
const { createManualEvidenceSourceIntent } = require("../../radar-company/manual-evidence-source-intent.js");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { createManualEvidenceSourceRecoveryService } = require("../../radar-company/manual-evidence-source-recovery-service.js");
const { createManualEvidenceRecoveryService } = require("../../radar-company/manual-evidence-recovery-service.js");
const { createManualEvidenceAiEvaluator } = require("../../radar-company/manual-evidence-ai-evaluator.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createManualEvidenceUrlService } = require("../../radar-company/manual-evidence-url-service.js");
const { createFinancingRadarAdminService } = require("../../radar-company/admin-service.js");
const { createServerManualEvidenceRuntime } = require("../../server/server-manual-evidence-runtime.js");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresManualEvidenceSourceRetryStore } = require("../../storage/postgres/radar/postgres-manual-evidence-source-retry-store.js");
const { createPostgresManualEvidenceStageRecoveryStore } = require("../../storage/postgres/radar/postgres-manual-evidence-stage-recovery-store.js");
const { createPostgresManualEvidenceRetentionStore } = require("../../storage/postgres/radar/postgres-manual-evidence-retention-store.js");
const { writeStderr } = require("../../shared/cli-output.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
const key = "source-gap-process", taskId = resolveFinancingIngestTaskIdentity({ storageKey: key }).taskId;
function parseSourceGapTarget(args) {
  const fault = args[3];
  if (args.length !== 4 || !["before-source-checkpoint", "before-source-ack", ""].includes(fault)) throw new Error("Invalid source gap barrier");
  return { ...parseTarget([...args.slice(0, 3), ""]), fault };
}
function rootDirectory(schema) { return path.join(os.tmpdir(), `${schema}-source-gap`); }
function sourceDirectory(schema) { return path.join(rootDirectory(schema), "data", "financing-radar-sources"); }
async function verifyManualEvidenceSourceGap({ query, target, schema, pool }) {
  parseSourceGapTarget([target.host, String(target.port), schema, ""]);
  try {
    const candidate = { id: key, storageKey: key, companyName: "星河", autoIngestTaskId: taskId };
    await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [key, JSON.stringify(candidate)]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
      VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, key,
      JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
    const readCandidate = async () => (await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    const readLedger = async () => (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0];
    const readRetained = async () => (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE namespace='radar-evidence-source-v1' AND owner_id=$1", [key])).rows;
    const originalLedger = await readLedger();
    const crashed = await runProcess({ target, schema, fault: "before-source-checkpoint", workerFile: __filename, validate: parseSourceGapTarget });
    assert.deepEqual(crashed.counts, { fetches: 1, models: 0 });
    const afterCrash = await readCandidate();
    assert.equal(afterCrash.data.sourceTextRef, undefined);
    assert.equal(afterCrash.work_checkpoint.manualEvidenceProgress.completed.length, 0);
    assert.equal(afterCrash.work_checkpoint.manualEvidenceProgress.fetchBudget.attempts.length, 1);
    assert.equal((await readRetained()).length, 0);
    const sources = createFinancingCandidateSourceStore({ sourceDir: sourceDirectory(schema) });
    assert.match(await sources.readRadarCandidateSourceSnapshot(crashed.snapshot), /强杀窗口来源正文/);
    const ids = await sources.listSourceRetentionIntents(); await sources.closeSourceRetentionScan();
    assert.equal(ids.length, 1);
    const intent = await sources.readSourceRetentionIntent(ids[0]);
    assert.equal(intent.version, 2); assert.equal(intent.identity.version, Number(afterCrash.version));
    assert.equal(intent.progress.completed.length, 1);
    assert.deepEqual(intent.progress.fetchBudget, afterCrash.work_checkpoint.manualEvidenceProgress.fetchBudget);
    assert.equal(intent.progress.requestKey, afterCrash.work_checkpoint.manualEvidenceProgress.requestKey);
    assert.equal(intent.progress.inputRevision, afterCrash.work_checkpoint.manualEvidenceProgress.inputRevision);
    await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE candidate_key=$1", [key]);
    // A fresh process commits the receipt, then dies before acknowledging the local intent.
    const second = await runProcess({ target, schema, fault: "before-source-ack", workerFile: __filename, validate: parseSourceGapTarget });
    assert.deepEqual(second.counts, { fetches: 0, models: 0 });
    const retained = await readRetained(); assert.equal(retained.length, 1);
    assert.deepEqual(retained[0].data.sourceSnapshot, crashed.snapshot);
    await fs.access(path.join(sourceDirectory(schema), `${ids[0]}.intent.json`));
    const restoredCandidate = await readCandidate();
    assert.equal(Number(restoredCandidate.version), Number(afterCrash.version) + 1);
    assert.equal(restoredCandidate.work_checkpoint.manualEvidenceProgress.completed.length, 1);
    assert.deepEqual(restoredCandidate.work_checkpoint.manualEvidenceProgress.fetchBudget, afterCrash.work_checkpoint.manualEvidenceProgress.fetchBudget);
    assert.deepEqual(restoredCandidate.work_checkpoint.manualEvidenceTimeBudget, afterCrash.work_checkpoint.manualEvidenceTimeBudget);
    assert.equal(restoredCandidate.lease_id, afterCrash.lease_id);
    assert.deepEqual(await readLedger(), originalLedger);
    await query("UPDATE wiki_pipeline_stage_checkpoints SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [`radar-source-retry-v1:${ids[0]}:ack`]);
    const final = await runProcess({ target, schema, fault: "", workerFile: __filename, validate: parseSourceGapTarget });
    assert.deepEqual(final.counts, { fetches: 0, models: 0 }); assert.equal(final.result.retained, 1);
    const ackRecord = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-source-retry-v1:${ids[0]}:ack`])).rows[0].data;
    assert.equal(ackRecord.attempts, 2); assert.equal(ackRecord.status, "completed");
    assert.deepEqual(await readRetained(), retained); assert.deepEqual(await readCandidate(), restoredCandidate);
    assert.deepEqual(await readLedger(), originalLedger);
    await assert.rejects(fs.access(path.join(sourceDirectory(schema), `${ids[0]}.intent.json`)), { code: "ENOENT" });
    await fs.access(path.join(sourceDirectory(schema), `${ids[0]}.retained.json`));
    const bodyText = await sources.readRadarCandidateSourceSnapshot(intent.sourceSnapshot);
    const duplicates = await Promise.all(Array.from({ length: 8 }, () => sources.storeRadarCandidateSourceSnapshot(candidate, bodyText,
      { retentionIdentity: intent.identity, retentionProgress: intent.progress })));
    assert.ok(duplicates.every(value => value.snapshot.ref === intent.sourceSnapshot.ref));
    await assert.rejects(fs.access(path.join(sourceDirectory(schema), `${ids[0]}.intent.json`)), { code: "ENOENT" });
    assert.deepEqual(await readRetained(), retained); assert.deepEqual(await readCandidate(), restoredCandidate);
    assert.deepEqual(await readLedger(), originalLedger);
    const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
    const store = { isEnabled: () => true, ...createPostgresManualEvidenceSourceRetryStore({ withClient }), ...createPostgresManualEvidenceStageRecoveryStore({ withClient }), ...createPostgresManualEvidenceRetentionStore({ withClient }) };
    const admin = createFinancingRadarAdminService({ rootDir: rootDirectory(schema), postgresWikiStore: store });
    const read = await admin.runAction({ action: "read-retained-evidence", retentionId: retained[0].data.id });
    assert.equal(read.ok, true, read.error); assert.match(read.text, /强杀窗口来源正文/);
    const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: value => value.storageKey, dateOrNull: value => value });
    Object.assign(store, createPostgresRadarModelBudgetStore({ withClient }), {
      readFinancingRadarState: async () => ({ candidates: [(await readCandidate()).data] }),
      listManualEvidenceRecoveryCandidates: async options => (await work.listManualEvidenceRecoveryCandidates(options)).filter(value => value.candidateId === key),
      checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork,
      checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork, releaseFinancingRadarCandidateWork: work.releaseCandidateWork
    });
    let fetches = 0, models = 0;
    const service = createManualEvidenceUrlService({ sourceDir: sourceDirectory(schema),
      crawlerService: { fetchPublicPage: async () => { fetches++; throw new Error("completed source must not be fetched again"); } },
      evidenceEvaluator: createManualEvidenceAiEvaluator({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
        recordUsage: async () => {}, fetchImpl: async () => { models++; return { ok: true, json: async () => ({ usage: { total_tokens: 20 },
          choices: [{ message: { content: '{"companyMatch":true}' } }] }) }; } }) });
    const recovery = createManualEvidenceRecoveryService({ store, workService: createServerManualEvidenceRuntime(store),
      supplement: service.supplementCandidateEvidence, reevaluate: service.reevaluateCandidateEvidence });
    try {
      const resumed = await recovery.consumePending();
      assert.equal(resumed.consumed, true, resumed.error); assert.equal(resumed.result.ok, true, resumed.result.error);
      assert.equal(fetches, 0); assert.equal(models, 1);
      const completed = await readCandidate();
      assert.equal(completed.work_checkpoint.manualEvidence.stage, "evaluated");
      assert.deepEqual(completed.work_checkpoint.manualEvidenceProgress.fetchBudget, afterCrash.work_checkpoint.manualEvidenceProgress.fetchBudget);
      const paid = await readLedger(); assert.equal(paid.data.calls.length, 1); assert.deepEqual(paid.data.limits, originalLedger.data.limits);
      assert.equal((await recovery.consumePending()).consumed, false); assert.equal(models, 1);
    } finally { await recovery.stop(); }
    const retryIntent = createManualEvidenceSourceIntent({ ...intent.identity, candidateKey: "source-retry-fixture" }, intent.sourceSnapshot, intent.progress).intent;
    const contenders = await Promise.all(Array.from({ length: 8 }, (_, index) => store.claimManualEvidenceSourceRecovery(retryIntent, `retry-${index}`)));
    assert.equal(contenders.filter(value => value.claimed).length, 1);
    let claim = contenders.find(value => value.claimed).claim;
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(claim.attempt, attempt);
      const failed = await store.finishManualEvidenceSourceRecovery(claim, { status: "failed", error: "injected missing body" });
      assert.equal(failed.ok, true, failed.error);
      const waiting = await store.claimManualEvidenceSourceRecovery(retryIntent, "too-soon");
      assert.equal(waiting.claimed, false);
      if (attempt < 3) {
        // Advance only the fixture scheduling clock, preserving attempts and prior failures.
        await query("UPDATE wiki_pipeline_stage_checkpoints SET data=jsonb_set(data,'{nextAttemptAt}','0'::jsonb) WHERE task_id=$1", [claim.id]);
        claim = (await store.claimManualEvidenceSourceRecovery(retryIntent, `retry-next-${attempt}`)).claim;
      } else assert.equal(waiting.blocked, true);
    }
    const retryPreview = await store.readManualEvidenceSourceRecoveryRetry({ intentId: retryIntent.id, phase: "reconcile" });
    assert.equal(retryPreview.status, "blocked"); assert.equal(retryPreview.attempts, 3); assert.equal(retryPreview.manualGrants, 0);
    const grantedRetry = await store.grantManualEvidenceSourceRecoveryRetry({ intentId: retryIntent.id, phase: "reconcile",
      expectedRevision: retryPreview.revision, actor: "fixture-admin", evidence: "已确认来源存储恢复" });
    assert.equal(grantedRetry.ok, true, grantedRetry.error); assert.equal(grantedRetry.manualGrants, 1);
    assert.equal((await store.grantManualEvidenceSourceRecoveryRetry({ intentId: retryIntent.id, phase: "reconcile",
      expectedRevision: retryPreview.revision, actor: "fixture-admin", evidence: "stale" })).code, "RADAR_SOURCE_RETRY_GRANT_CONFLICT");
    const manuallyGranted = await store.claimManualEvidenceSourceRecovery(retryIntent, "manual-grant");
    assert.equal(manuallyGranted.claim.attempt, 4);
    await store.finishManualEvidenceSourceRecovery(manuallyGranted.claim, { status: "failed", error: "still unavailable" });
    assert.equal((await store.claimManualEvidenceSourceRecovery(retryIntent, "manual-exhausted")).blocked, true);
    const ackIntent = createManualEvidenceSourceIntent({ ...intent.identity, candidateKey: "source-ack-fixture" }, intent.sourceSnapshot, intent.progress).intent;
    const bodyClaim = await store.claimManualEvidenceSourceRecovery(ackIntent, "ack-body");
    await store.finishManualEvidenceSourceRecovery(bodyClaim.claim, { status: "completed" });
    const beforeAck = (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [bodyClaim.claim.id])).rows[0];
    const acknowledgements = await Promise.all(Array.from({ length: 8 }, (_, index) => store.claimManualEvidenceSourceAcknowledgement(ackIntent, `ack-${index}`)));
    assert.equal(acknowledgements.filter(value => value.claimed).length, 1);
    let ackClaim = acknowledgements.find(value => value.claimed).claim;
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(ackClaim.attempt, attempt);
      assert.equal((await store.finishManualEvidenceSourceRecovery(ackClaim, { status: "failed", error: "injected local permission error" })).ok, true);
      const waiting = await store.claimManualEvidenceSourceAcknowledgement(ackIntent, "ack-too-soon");
      assert.equal(waiting.claimed, false);
      if (attempt < 3) {
        await query("UPDATE wiki_pipeline_stage_checkpoints SET data=jsonb_set(data,'{nextAttemptAt}','0'::jsonb) WHERE task_id=$1", [ackClaim.id]);
        ackClaim = (await store.claimManualEvidenceSourceAcknowledgement(ackIntent, `ack-next-${attempt}`)).claim;
      } else assert.equal(waiting.blocked, true);
    }
    assert.deepEqual((await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [bodyClaim.claim.id])).rows[0], beforeAck);
    assert.equal((await readLedger()).data.calls.length, 1);
  } finally { await fs.rm(rootDirectory(schema), { recursive: true, force: true }); }
}
async function worker(args) {
  const { target, schema, fault } = parseSourceGapTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const counts = { fetches: 0, models: 0 };
  const barrier = async (phase, payload = {}) => {
    if (fault === phase) { process.send({ phase, counts, ...payload }); await new Promise(() => {}); }
  };
  try {
    const sources = createFinancingCandidateSourceStore({ sourceDir: sourceDirectory(schema) });
    const store = { isEnabled: () => true, ...createPostgresManualEvidenceSourceRetryStore({ withClient }), ...createPostgresManualEvidenceStageRecoveryStore({ withClient }), ...createPostgresManualEvidenceRetentionStore({ withClient }) };
    let result;
    if (fault === "before-source-checkpoint") {
      const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: value => value.storageKey, dateOrNull: value => value });
      Object.assign(store, {
        readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
        checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork,
        releaseFinancingRadarCandidateWork: work.releaseCandidateWork,
        checkpointFinancingRadarCandidateWork: async (...args) => {
          const patch = args[2]?.candidateSourcePatch;
          if (patch) await barrier("before-source-checkpoint", { snapshot: patch.sourceTextSnapshot });
          return work.checkpointCandidateWork(...args);
        }
      });
      const service = createManualEvidenceUrlService({ sourceDir: sourceDirectory(schema),
        crawlerService: { fetchPublicPage: async url => { counts.fetches++; return { url, title: "来源", text: "强杀窗口来源正文。".repeat(40) }; } },
        evidenceEvaluator: { evaluate: async () => { counts.models++; assert.fail("source checkpoint must precede model"); } } });
      result = await createServerManualEvidenceRuntime(store).run(key, (candidate, context) => service.supplementCandidateEvidence(candidate, { urls: ["https://fixture.test/"] }, {}, context));
      assert.fail(`source barrier was not reached: ${result.error}`);
    } else {
      const acknowledge = sources.acknowledgeSourceRetentionIntent;
      sources.acknowledgeSourceRetentionIntent = async id => { await barrier("before-source-ack"); return acknowledge(id); };
      const recovery = createManualEvidenceSourceRecoveryService({ sourceStore: sources, store });
      try { result = await recovery.consume(); assert.equal(result.ok, true, result.error); assert.deepEqual(result.failures, []); }
      finally { await recovery.stop(); }
    }
    process.send({ phase: "completed", counts, result });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { verifyManualEvidenceSourceGap, parseSourceGapTarget };
