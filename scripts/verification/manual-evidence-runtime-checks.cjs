"use strict";
const assert = require("node:assert/strict");
const { createPostgresRadarStore } = require("../../storage/postgres/postgres-radar-store.js");
const { createFinancingRadarAdminService } = require("../../radar-company/admin-service.js");
const { createHash } = require("node:crypto");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerManualEvidenceRuntime } = require("../../server/server-manual-evidence-runtime.js");
const { createManualEvidenceAiEvaluator } = require("../../radar-company/manual-evidence-ai-evaluator.js");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
async function verifyManualEvidenceRuntime({ pool, query }) {
  const key = "manual-evidence-runtime";
  const taskId = resolveFinancingIngestTaskIdentity({ storageKey: key }).taskId;
  const candidate = { id: key, storageKey: key, autoIngestTaskId: taskId, companyName: "星河", autoIngestJobId: "", autoIngestDraftId: "retained-draft" };
  const text = "星河制造机器人，完成A轮亿元融资";
  const digest = createHash("sha256").update(text).digest("hex");
  const ref = `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`;
  const source = { sourceTextRef: ref, sourceTextSnapshot: { version: 1, ref, digest, byteSize: Buffer.byteLength(text) },
    sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: [] };
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version,workflow_outcome)
    VALUES($1,$2,1,'failed')`, [key, JSON.stringify(candidate)]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
    VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${taskId}`, key,
    JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 }, calls: [], requestOutputTokenLimit: 1024 })]);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: candidate => candidate.storageKey, dateOrNull: value => value });
  let failRelease = true, calls = 0, oldContext;
  const store = { isEnabled: () => true, ...createPostgresRadarModelBudgetStore({ withClient }),
    readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
    checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork,
    checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork,
    releaseFinancingRadarCandidateWork: (...args) => { if (failRelease) throw new Error("injected final candidate commit failure"); return work.releaseCandidateWork(...args); } };
  const model = () => createManualEvidenceAiEvaluator({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture", baseUrl: "https://fixture.invalid/v1" }),
    recordUsage: async () => {}, fetchImpl: async () => {
      calls++;
      const saved = (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].data;
      assert.equal(saved.sourceTextRef, ref, "source must be visible before HTTP model request");
      assert.equal(saved.autoIngestDraftId, "retained-draft");
      return { ok: true, json: async () => ({ usage: { total_tokens: 20 }, choices: [{ message: { content: JSON.stringify({ companyMatch: true }) } }] }) };
    } });
  const operation = async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...source });
    oldContext ||= context;
    const evaluation = await model().evaluate(candidate, [{ url: "https://source.test", text }], {}, context);
    assert.equal(evaluation.status, "succeeded");
    return { ok: true, candidate: { ...candidate, ...source, manualEvidenceEvaluation: evaluation, manualEvidenceEvaluationStatus: evaluation.status } };
  };
  const first = await createServerManualEvidenceRuntime(store).run(key, operation);
  assert.equal(first.code, "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED"); assert.equal(calls, 1);
  const originalLedger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].data.sourceTextRef, ref);
  await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE candidate_key=$1", [key]);
  failRelease = false;
  const next = await createServerManualEvidenceRuntime(store).run(key, operation);
  assert.equal(next.ok, true, next.error); assert.equal(calls, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data, originalLedger);
  const stale = await model().evaluate(candidate, [{ url: "https://source.test", text }], {}, oldContext);
  assert.equal(stale.status, "failed"); assert.equal(calls, 1);
  assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].data.manualEvidenceBudgetTaskId, taskId);
  await query("UPDATE wiki_financing_radar_candidates SET data=data-'manualEvidenceBudgetTaskId' WHERE candidate_key=$1", [key]);
  const history = await createServerManualEvidenceRuntime(store).run(key, operation);
  assert.equal(history.code, "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED"); assert.equal(calls, 1);
  const wrongPurpose = await work.claimCandidateWork([candidate], { leaseId: "wrong-purpose", purpose: "correct_name" });
  assert(wrongPurpose);
  assert.equal(await work.checkpointCandidateWork(wrongPurpose.work, {}, { candidateSourcePatch: source }), null);
  await assert.rejects(work.checkpointCandidateWork(wrongPurpose.work, {}, { candidateSourcePatch: { ...source, workflow: {} } }), /引用无效/);
  assert.equal(Number((await query("SELECT version FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0].version), wrongPurpose.work.version);
  await work.releaseCandidateWork(wrongPurpose.work, {});
  const expired = await work.claimCandidateWork([candidate], { leaseId: "expired", purpose: "evaluate_manual_evidence" });
  assert(expired);
  await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE candidate_key=$1", [key]);
  assert.equal(await work.checkpointCandidateWork(expired.work, {}, { candidateSourcePatch: source }), null);
  await query("UPDATE wiki_financing_radar_candidates SET workflow_outcome='published' WHERE candidate_key=$1", [key]);
  const published = await createServerManualEvidenceRuntime(store).run(key, () => assert.fail("must not reopen published candidate"));
  assert.equal(published.code, "RADAR_MANUAL_EVIDENCE_BUSY");
  const reviewStore = createPostgresRadarStore({ query, withClient });
  const admin = createFinancingRadarAdminService({ postgresWikiStore: { ...reviewStore, isEnabled: () => true } });
  const beforeReview = (await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
  const review = await admin.runAction({ action: "preview-evidence-recovery", candidateId: key });
  assert.equal(review.ok, true, review.error);
  assert.equal(review.taskId, taskId); assert.equal(review.model.usage.chargedCalls, 1);
  assert.equal(review.retained.draftId, "retained-draft"); assert.equal(review.retained.sourceSnapshot.ref, ref);
  assert.equal(review.outcome, "published"); assert.equal(review.automaticGrantAllowed, false);
  assert.equal(review.time.version, 2); assert.equal(calls, 1);
  assert.deepEqual((await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0], beforeReview);
  const confirmationInput = { action: "confirm-evidence-recovery-review", candidateId: key,
    expectedSnapshotHash: review.snapshotHash, evidence: "isolated fixture: original budget and source retained", conclusion: "history-unresolved", actor: "forged" };
  const confirmations = await Promise.all([1, 2].map(() => admin.runAction(confirmationInput, { actor: "fixture-admin" })));
  assert.equal(confirmations.every(result => result.ok), true, JSON.stringify(confirmations));
  assert.equal(confirmations.filter(result => result.replayed).length, 1);
  assert.deepEqual(confirmations[0].receipt, confirmations[1].receipt);
  assert.equal(confirmations[0].receipt.actor, "fixture-admin");
  assert.equal(confirmations[0].receipt.recoveryUnblocked, false);
  assert.equal((await admin.runAction({ ...confirmationInput, evidence: "changed evidence" }, { actor: "fixture-admin" })).code, "RADAR_EVIDENCE_REVIEW_CONFLICT");
  assert.equal(Number((await query("SELECT count(*) FROM wiki_audit_events WHERE id=$1", [confirmations[0].receipt.id])).rows[0].count), 1);
  assert.deepEqual((await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0], beforeReview);
  await query("UPDATE wiki_pipeline_stage_checkpoints SET revision=revision+1 WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`]);
  assert.equal((await admin.runAction(confirmationInput, { actor: "fixture-admin" })).code, "RADAR_EVIDENCE_REVIEW_CONFLICT");
  const duplicate = `${key}-duplicate`;
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [duplicate, JSON.stringify({ id: key })]);
  assert.equal((await admin.runAction({ action: "preview-evidence-recovery", candidateId: key })).code, "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED");
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [duplicate]);

}
module.exports = { verifyManualEvidenceRuntime };
