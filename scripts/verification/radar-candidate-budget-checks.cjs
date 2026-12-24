"use strict";

const assert = require("node:assert/strict");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createFinancingCandidateModelBudgetContextService } = require("../../radar-company/financing-candidate-model-budget-context-service.js");
const { createFinancingModelBudgetSessionService } = require("../../radar-company/financing-model-budget-session-service.js");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideRemediationQueueAction } = require("../../quality/wiki-lint-remediation-queue-policy.js");

async function verifyCandidateBudget({ seed, query, pool, withClient, candidateStore, modelBudgets, sessions, initializer, request }) {
  const key = "candidate-budget-work";
  await seed(key);
  const claim = await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: key }], {
    leaseId: "candidate-budget-lease", nowMs: Date.now(), purpose: "normalize_semantics", leaseDurationMs: 60000
  });
  assert.ok(claim);
  assert.equal((await modelBudgets.bindRadarCandidateModelBudgetIdentity({ ...claim.work, version: claim.work.version - 1 },
    claim.candidate, "stale-identity")).code, "RADAR_CANDIDATE_LEASE_LOST");
  const contextService = createFinancingCandidateModelBudgetContextService({ store: modelBudgets, budgetSessions: sessions });
  const prepared = await contextService.prepare(claim);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.claim.work.version, claim.work.version + 1);
  assert.equal(prepared.claim.candidate.autoIngestDraftId, `draft-${key}`);
  assert.equal(prepared.claim.candidate.autoIngestAttempts, 1);
  assert.equal((await contextService.prepare(prepared.claim)).claim.work.version, prepared.claim.work.version);
  const reserved = await prepared.context.modelCallBudget.reserve({ ...request, operationBudget: { maxCalls: 1, priorCalls: 0 } });
  assert.equal(reserved.ok, true);
  const identity = { ...prepared.claim.work, kind: "candidate-work", taskId: prepared.claim.candidate.autoIngestTaskId };
  const originalLedger = await modelBudgets.readRadarModelBudget(identity);
  let signalFence;
  const firstFence = new Promise(resolve => { signalFence = resolve; });
  let observing = false;
  const observedStore = createPostgresRadarModelBudgetStore({ withClient: async action => {
    const client = await pool.connect();
    try { return await action({ query: async (sql, params) => {
      const result = await client.query(sql, params);
      if (observing && sql.includes("candidate_execution_owner") && result.rows.length) signalFence();
      return result;
    } }); } finally { client.release(); }
  } });
  const observedSessions = createFinancingModelBudgetSessionService({ store: observedStore,
    createBudgetService: createModelCallBudgetService, initializeCheckpoint: initializer.initialize });
  const settling = await observedSessions.open({ identity });
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT task_id FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE", [`radar-model-budget-v1:${identity.taskId}`]);
    await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()+interval '1 second' WHERE candidate_key=$1", [key]);
    observing = true;
    const pending = settling.budget.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 1 });
    await Promise.race([firstFence, pending.then(() => { throw new Error("Settlement ended before the candidate lease fence"); })]);
    await query("SELECT pg_sleep(1.1)");
    await blocker.query("COMMIT");
    assert.equal((await pending).ok, false);
  } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  await query("UPDATE wiki_financing_radar_candidates SET lease_id='', lease_expires_at=NULL WHERE candidate_key=$1", [key]);
  await query("UPDATE wiki_jobs SET status='running', lease_id='ingest-budget-lease', lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [key]);
  const ingestIdentity = { taskId: identity.taskId, candidateKey: key, jobId: key, leaseId: "ingest-budget-lease" };
  const ingest = await sessions.open({ identity: ingestIdentity });
  assert.equal(ingest.ok, true);
  assert.equal((await ingest.budget.reserve(request)).code, "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.equal((await ingest.budget.reserve({ ...request, operation: "other-stage" })).code, "MODEL_BUDGET_EXHAUSTED");
  const ledger = await modelBudgets.readRadarModelBudget(ingestIdentity);
  assert.equal(ledger.revision, originalLedger.revision);
  assert.equal(ledger.checkpoint.calls[0].status, "reserved");
  assert.deepEqual(ledger.checkpoint.operationBudgets[request.operation], { maxCalls: 1, historicalCalls: 0 });
  assert.equal((await modelBudgets.readRadarModelBudget(identity)).code, "RADAR_CANDIDATE_LEASE_LOST");
  const entryId = "candidate-budget-published-entry";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)",
    [entryId, JSON.stringify({ id: entryId, type: "公司", status: "已发布" })]);
  await query("UPDATE wiki_financing_radar_candidates SET workflow_outcome='published', data=data || $2::jsonb WHERE candidate_key=$1",
    [key, JSON.stringify({ autoIngestEntryId: entryId })]);
  await query(`INSERT INTO wiki_jobs (id,job_type,payload,status,lease_id,lease_expires_at)
    VALUES ('classification-budget-job','company-directory-classification',$1::jsonb,'running','classification-owner',clock_timestamp()+interval '1 minute')`,
  [JSON.stringify({ entryId })]);
  const classificationIdentity = { kind: "classification-job", candidateKey: key, taskId: identity.taskId,
    jobId: "classification-budget-job", leaseId: "classification-owner", entryId };
  const classificationBinding = await modelBudgets.readRadarClassificationBudgetBinding(classificationIdentity);
  assert.equal(classificationBinding.candidate.storageKey, key);
  assert.equal(classificationBinding.candidate.autoIngestTaskId, identity.taskId);
  const classified = await sessions.open({ identity: classificationIdentity });
  assert.equal(classified.ok, true, classified.error);
  assert.equal((await classified.budget.reserve({ ...request, operation: "directory-classification" })).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await modelBudgets.readRadarModelBudget(classificationIdentity)).revision, ledger.revision);
  await query(`INSERT INTO wiki_jobs (id,job_type,payload,status,lease_id,lease_expires_at)
    VALUES ('fact-audit-budget-job','wiki-lint-fact-audit',$1::jsonb,'running','audit-owner',clock_timestamp()+interval '1 minute')`,
  [JSON.stringify({ entryId })]);
  const auditIdentity = { ...classificationIdentity, kind: "fact-audit-job", jobId: "fact-audit-budget-job", leaseId: "audit-owner" };
  assert.equal((await modelBudgets.readRadarFactAuditBudgetBinding(auditIdentity)).candidate.storageKey, key);
  assert.equal((await modelBudgets.readRadarClassificationBudgetBinding(auditIdentity)).ok, false);
  assert.equal((await modelBudgets.readRadarModelBudget({ ...classificationIdentity, kind: "fact-audit-job" })).ok, false);
  const audited = await sessions.open({ identity: auditIdentity });
  assert.equal(audited.ok, true, audited.error);
  assert.equal((await audited.budget.reserve({ ...request, operation: "wiki_lint_ai_fact_review" })).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await modelBudgets.readRadarModelBudget(auditIdentity)).revision, ledger.revision);
  const finding = { id: "repair-budget-finding", targetType: "entry", targetId: entryId, status: "open", category: "thin_company_intro" };
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [finding.id, JSON.stringify(finding)]);
  const repairQueue = createPostgresRemediationQueueStore({ withClient, mapJobRow: row => ({ id: row.id, payload: row.payload }) });
  const repairJob = (await repairQueue.enqueueRemediationJob({ entryId, findingId: finding.id, targetField: "summary" }, { decideNext: decideRemediationQueueAction })).job;
  await query("UPDATE wiki_jobs SET status='running',lease_id='repair-owner',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [repairJob.id]);
  const repairIdentity = { ...classificationIdentity, kind: "remediation-job", jobId: repairJob.id, leaseId: "repair-owner" };
  assert.equal((await modelBudgets.readRadarRemediationBudgetBinding(repairIdentity)).candidate.storageKey, key);
  assert.equal((await modelBudgets.readRadarFactAuditBudgetBinding(repairIdentity)).ok, false);
  const repaired = await sessions.open({ identity: repairIdentity });
  assert.equal(repaired.ok, true, repaired.error);
  assert.equal((await repaired.budget.reserve({ ...request, operation: "wiki_lint_patch" })).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await modelBudgets.readRadarModelBudget(repairIdentity)).revision, ledger.revision);
  await query("UPDATE wiki_lint_findings SET status='resolved', data=jsonb_set(data,'{status}','\"resolved\"'::jsonb) WHERE id=$1", [finding.id]);
  assert.equal((await modelBudgets.readRadarModelBudget(repairIdentity)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  await query("UPDATE wiki_lint_findings SET status='open', data=$2::jsonb WHERE id=$1", [finding.id, JSON.stringify(finding)]);
  await query("UPDATE wiki_jobs SET lease_id='replacement' WHERE id=$1", [repairJob.id]);
  assert.equal((await modelBudgets.readRadarModelBudget(repairIdentity)).code, "JOB_EXECUTION_LEASE_LOST");
  repairIdentity.leaseId = "replacement";
  await query("UPDATE wiki_jobs SET lease_id='replacement' WHERE id='fact-audit-budget-job'");
  assert.equal((await modelBudgets.readRadarModelBudget(auditIdentity)).code, "JOB_EXECUTION_LEASE_LOST");
  auditIdentity.leaseId = "replacement";
  await query("UPDATE wiki_jobs SET lease_id='replacement' WHERE id='classification-budget-job'");
  assert.equal((await modelBudgets.readRadarModelBudget(classificationIdentity)).code, "JOB_EXECUTION_LEASE_LOST");
  classificationIdentity.leaseId = "replacement";
  await query("DELETE FROM wiki_entries WHERE id=$1", [entryId]);
  assert.equal((await modelBudgets.readRadarModelBudget(classificationIdentity)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  assert.equal((await modelBudgets.readRadarModelBudget(auditIdentity)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  assert.equal((await modelBudgets.readRadarModelBudget(repairIdentity)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");

}

module.exports = { verifyCandidateBudget };
