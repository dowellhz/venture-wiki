"use strict";

const assert = require("node:assert/strict");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const {
  createFinancingModelBudgetSessionService
} = require("../../radar-company/financing-model-budget-session-service.js");
const {
  createFinancingPublishedEntryBudgetContextService
} = require("../../radar-company/financing-published-entry-budget-context-service.js");
const {
  createPostgresRadarModelBudgetStore
} = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");

async function verifyCeoRecoveryBudget({ pool, query }) {
  const schema = (await query("SELECT current_schema() AS name")).rows[0]?.name;
  assert.match(schema || "", /^rag_recovery_check_\d+$/);
  const entryId = "ceo-recovery-company";
  const candidateKey = "ceo-recovery-candidate";
  const taskId = "ceo-recovery-business";
  const jobId = "ceo-recovery-job";
  const originalLease = "ceo-recovery-lease-1";
  const replacementLease = "ceo-recovery-lease-2";
  const entry = { id: entryId, type: "公司", title: "恢复测试公司", status: "已发布" };
  const candidate = {
    id: candidateKey,
    companyName: entry.title,
    autoIngestTaskId: taskId,
    autoIngestEntryId: entryId,
    workflow: { stage: "published", outcome: "published" }
  };
  const payload = { entryId, ceoRecoveryVersion: 1, entryRevision: 1 };
  const ledger = {
    version: 1,
    taskId,
    limits: { maxCalls: 4, maxTokens: 4000, maxDurationMs: 86400000 },
    requestOutputTokenLimit: 256,
    startedAt: Date.now(),
    calls: []
  };
  await query("INSERT INTO wiki_entries(id,title,entry_type,status,data,revision) VALUES($1,$2,'公司','已发布',$3,1)",
    [entryId, entry.title, JSON.stringify(entry)]);
  await query(`INSERT INTO wiki_financing_radar_candidates
    (candidate_key,company_name,status,auto_ingest_status,workflow_stage,workflow_outcome,data)
    VALUES($1,$2,'已发布','completed','published','published',$3)`,
  [candidateKey, entry.title, JSON.stringify(candidate)]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,version,lease_id,lease_expires_at,data)
    VALUES($1,'company-ceo-recovery','running',$2,1,$3,clock_timestamp()+interval '5 minutes',$4)`,
  [jobId, JSON.stringify(payload), originalLease,
    JSON.stringify({ id: jobId, type: "company-ceo-recovery", status: "running", payload, version: 1 })]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id,namespace,owner_type,owner_id,status,design_version,data,revision)
    VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',$3,1)`,
  [`radar-model-budget-v1:${taskId}`, candidateKey, JSON.stringify(ledger)]);

  const withClient = async run => {
    const client = await pool.connect();
    try { return await run(client); } finally { client.release(); }
  };
  const store = createPostgresRadarModelBudgetStore({ withClient });
  const sessions = createFinancingModelBudgetSessionService({
    store,
    createBudgetService: createModelCallBudgetService
  });
  const prepare = createFinancingPublishedEntryBudgetContextService({
    kind: "ceo-recovery-job",
    budgetSessions: sessions,
    readBinding: store.readRadarCeoRecoveryBudgetBinding
  }).prepare;
  const job = { id: jobId, payload };
  const first = await prepare(job, {
    executionLease: { jobId, leaseId: originalLease },
    checkpoint: async () => ({ ok: true })
  });
  assert.equal(first.ok, true);
  assert.equal(first.context.radarBusinessTaskId, taskId);
  assert.equal(first.context.modelCallOutputTokenLimit, 256);
  const reserved = await first.context.modelCallBudget.reserve({
    operation: "person_ceo_name_extraction",
    model: "fixture-model",
    requestRevision: "fixture-request-v1",
    maxTokens: 128,
    operationBudget: { maxCalls: 2, priorCalls: 0 }
  });
  assert.equal(reserved.ok, true);
  const afterReserve = (await query("SELECT data,revision FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
    [`radar-model-budget-v1:${taskId}`])).rows[0];
  assert.equal(Number(afterReserve.revision), 2);
  assert.equal(afterReserve.data.calls.length, 1);

  await query("UPDATE wiki_jobs SET lease_id=$2,lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1",
    [jobId, replacementLease]);
  const stale = await prepare(job, { executionLease: { jobId, leaseId: originalLease } });
  assert.equal(stale.ok, false);
  const replacement = await prepare(job, { executionLease: { jobId, leaseId: replacementLease } });
  assert.equal(replacement.ok, true);
  assert.equal(replacement.context.modelCallBudget.snapshot().calls.length, 1);

  const personJobId = "ceo-person-enrichment-job";
  const personLease = "ceo-person-enrichment-lease";
  const personPayload = { personId: "ceo-person", companyId: entryId };
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,version,lease_id,lease_expires_at,data)
    VALUES($1,'person-ceo-enrichment','running',$2,1,$3,clock_timestamp()+interval '5 minutes',$4)`,
  [personJobId, JSON.stringify(personPayload), personLease,
    JSON.stringify({ id: personJobId, type: "person-ceo-enrichment", status: "running", payload: personPayload, version: 1 })]);
  const preparePerson = createFinancingPublishedEntryBudgetContextService({
    kind: "person-enrichment-job",
    budgetSessions: sessions,
    readBinding: store.readRadarPersonEnrichmentBudgetBinding
  }).prepare;
  const person = await preparePerson({ id: personJobId, payload: { ...personPayload, entryId } }, {
    executionLease: { jobId: personJobId, leaseId: personLease },
    checkpoint: async () => ({ ok: true })
  });
  assert.equal(person.ok, true);
  assert.equal(person.context.radarBusinessTaskId, taskId);
  const personReservation = await person.context.modelCallBudget.reserve({
    operation: "person_fact_clean",
    model: "fixture-model",
    requestRevision: "person-clean-v1",
    maxTokens: 128
  });
  assert.equal(personReservation.ok, true);
  await query("UPDATE wiki_jobs SET lease_id='replacement-person-lease' WHERE id=$1", [personJobId]);
  assert.equal((await preparePerson({ id: personJobId, payload: { ...personPayload, entryId } }, {
    executionLease: { jobId: personJobId, leaseId: personLease }
  })).ok, false);
  const forged = await preparePerson({ id: personJobId, payload: { ...personPayload, entryId: "other-company" } }, {
    executionLease: { jobId: personJobId, leaseId: "replacement-person-lease" }
  });
  assert.equal(forged.ok, false);

  await query("UPDATE wiki_entries SET revision=revision+1 WHERE id=$1", [entryId]);
  const changed = await prepare(job, { executionLease: { jobId, leaseId: replacementLease } });
  assert.equal(changed.code, "CEO_RECOVERY_INPUT_CHANGED");
  const finalLedger = (await query("SELECT data,revision FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
    [`radar-model-budget-v1:${taskId}`])).rows[0];
  assert.equal(Number(finalLedger.revision), 3);
  assert.equal(finalLedger.data.calls.length, 2);
}

module.exports = { verifyCeoRecoveryBudget };
