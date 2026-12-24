"use strict";
const assert = require("node:assert/strict");
const { createPostgresRadarLateArtifactStore } = require("../../storage/postgres/radar/postgres-radar-late-artifact-store.js");
const { createRelationLateArtifactRepository } = require("../../storage/postgres/content-relation/postgres-relation-late-artifact-repository.js");
const { executeModelRequest } = require("../../ai/model-request-executor.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../shared/pipeline-checkpoint-contract.js");
const { radarScanTaskId } = require("../../shared/radar-scan-identity.js");

async function verifyLateExecutionArtifacts({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); } finally { client.release(); }
  };
  const store = createPostgresRadarLateArtifactStore({ query, withClient });
  const relationStore = createRelationLateArtifactRepository({ postgresWikiStore: { withClient } });
  await verifyTerminalLateArtifact({ store, query });
  await verifySupersededLateArtifact({ store, query });
  await verifyExpiredCandidateWorkArtifact({ store, query });
  await verifySupersededCandidateWorkArtifact({ store, query });
  await verifyExpiredScanArtifact({ store, query });
  await verifyRequeuedScanArtifact({ store, query });
  await verifyPublishedEntryJobArtifacts({ store, query });
  await verifyRelationProjectionArtifacts({ store, query });
  await verifyContentConnectionLateArtifact({ store: relationStore, query });
  await verifyTransientLateRetention({ pool, query });
}

async function verifyTransientLateRetention({ pool, query }) {
  const requestRevision = "9".repeat(64);
  const execution = await insertRunningFixture(query, "late-retention-retry", "late-retention-retry-lease",
    requestRevision);
  await query(`UPDATE wiki_jobs SET status='cancelled',completed_at=clock_timestamp(),
    updated_at=clock_timestamp(),lease_id='',lease_expires_at=NULL WHERE id=$1`, [execution.jobId]);
  let connectionAttempts = 0, fetches = 0, staleSettlements = 0;
  const transientStore = createPostgresRadarLateArtifactStore({ query, withClient: async action => {
    connectionAttempts += 1;
    if (connectionAttempts === 1) throw Object.assign(new Error("database temporarily unavailable"), { code: "57P01" });
    const client = await pool.connect();
    try { return await action(client); } finally { client.release(); }
  } });
  const controller = new AbortController();
  const request = executeModelRequest({
    config: { baseUrl: "https://fixture.invalid", model: "fixture-model", provider: "fixture" },
    prompt: "late retention retry", operation: "company_generation", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: {
      signal: controller.signal,
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-original" }),
        settle: async () => { staleSettlements += 1; return { ok: false }; }
      }
    },
    signalWithTimeout: signal => ({ signal, timedOut: () => false, clear() {} }),
    fetchImpl: async () => {
      fetches += 1;
      controller.abort(new DOMException("lease replaced", "AbortError"));
      return { ok: true, json: async () => ({ text: "late body after database recovery", usage: { total_tokens: 7 } }) };
    },
    parseResponse: payload => payload.text,
    retainLateResult: detail => transientStore.writeLateRadarModelArtifact(execution, {
      value: detail.value, model: "fixture-model", usage: detail.payload.usage
    }, artifactOptions(requestRevision)),
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  await assert.rejects(request, error => error.name === "AbortError"
    && error.lateResultRetention?.retained === true
    && error.budgetSettlement?.status === "uncertain");
  assert.equal(connectionAttempts, 2);
  assert.equal(fetches, 1);
  assert.equal(staleSettlements, 0);
  const retained = await transientStore.readLateRadarModelArtifact({ taskId: execution.taskId, requestKey: requestRevision });
  assert.equal(retained.ok, true, retained.error || retained.code);
  assert.equal(retained.value.value, "late body after database recovery");
}

async function verifyTerminalLateArtifact({ store, query }) {
  const fixture = await insertRunningFixture(query, "late-terminal", "lease-terminal", "a".repeat(64));
  await query(`UPDATE wiki_jobs SET status='cancelled',completed_at=clock_timestamp(),
    updated_at=clock_timestamp(),lease_id='',lease_expires_at=NULL WHERE id=$1`, [fixture.jobId]);
  const receipt = (await query(`SELECT * FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [fixture.jobId, fixture.leaseId])).rows[0];
  assert.equal(receipt.terminal_status, "cancelled");
  assert.equal(receipt.task_id, fixture.taskId);
  assert.equal(receipt.candidate_key, fixture.candidateKey);

  const value = { value: "late valid company body", warnings: [] };
  const options = artifactOptions("a".repeat(64));
  const first = await store.writeLateRadarModelArtifact(fixture, value, options);
  assert.equal(first.ok, true); assert.equal(first.duplicate, false);
  assert.equal(first.budgetSettlement.status, "uncertain");
  assert.equal(first.budgetSettlement.duplicate, false);
  const duplicate = await store.writeLateRadarModelArtifact(fixture, value, options);
  assert.equal(duplicate.ok, true); assert.equal(duplicate.duplicate, true);
  const conflict = await store.writeLateRadarModelArtifact(fixture, { ...value, value: "different" }, options);
  assert.equal(conflict.code, "TASK_ARTIFACT_UNAVAILABLE");

  const loaded = await store.readLateRadarModelArtifact({ taskId: fixture.taskId, requestKey: options.requestKey });
  assert.equal(loaded.ok, true); assert.equal(loaded.readOnly, true);
  assert.deepEqual(loaded.value, value);
  const page = await store.readLateRadarModelArtifacts({ limit: 1 });
  assert.equal(page.ok, true); assert.equal(page.items[0].jobId, fixture.jobId);
  assert.equal(page.items[0].reservationId, "reservation-original");
  assert.equal(page.items[0].budgetRequestRevision, options.budgetRequestRevision);
  const ledger = (await query(`SELECT data FROM wiki_pipeline_stage_checkpoints
    WHERE task_id=$1`, [`${RADAR_MODEL_BUDGET_NAMESPACE}:${fixture.taskId}`])).rows[0].data;
  assert.equal(ledger.calls[0].status, "uncertain");
  assert.equal(ledger.calls[0].actualTokens, null);
}

async function verifySupersededLateArtifact({ store, query }) {
  const fixture = await insertRunningFixture(query, "late-superseded", "lease-old", "b".repeat(64));
  await query(`UPDATE wiki_jobs SET lease_id='lease-new',lease_expires_at=clock_timestamp()+interval '5 minutes',
    version=version+1,updated_at=clock_timestamp() WHERE id=$1`, [fixture.jobId]);
  const receipt = (await query(`SELECT * FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [fixture.jobId, fixture.leaseId])).rows[0];
  assert.equal(receipt.terminal_status, "superseded");
  const options = artifactOptions("b".repeat(64));
  assert.equal((await store.writeLateRadarModelArtifact(fixture, {
    value: "old worker body", warnings: []
  }, options)).ok, true);
  const current = (await query("SELECT status,lease_id FROM wiki_jobs WHERE id=$1", [fixture.jobId])).rows[0];
  assert.deepEqual(current, { status: "running", lease_id: "lease-new" });
}

async function verifyExpiredCandidateWorkArtifact({ store, query }) {
  const execution = await insertCandidateWorkFixture(query, "candidate-expired", "candidate-lease-expired",
    "c".repeat(64), true);
  const result = await store.writeLateRadarModelArtifact(execution, {
    value: { companyName: "expired candidate result" }, model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("c".repeat(64)));
  assert.equal(result.ok, true);
  const receipt = (await query(`SELECT terminal_status,attempt_id FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [`candidate-work:${execution.candidateKey}`, execution.leaseId])).rows[0];
  assert.deepEqual(receipt, { terminal_status: "expired", attempt_id: execution.leaseId });
}

async function verifySupersededCandidateWorkArtifact({ store, query }) {
  const execution = await insertCandidateWorkFixture(query, "candidate-replaced", "candidate-lease-old",
    "d".repeat(64), false);
  await query(`UPDATE wiki_financing_radar_candidates SET lease_id='candidate-lease-new',
    lease_expires_at=clock_timestamp()+interval '5 minutes',version=version+1,updated_at=clock_timestamp()
    WHERE candidate_key=$1`, [execution.candidateKey]);
  const result = await store.writeLateRadarModelArtifact(execution, {
    value: { companyName: "replaced candidate result" }, model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("d".repeat(64)));
  assert.equal(result.ok, true);
  const current = (await query(`SELECT lease_id,version FROM wiki_financing_radar_candidates
    WHERE candidate_key=$1`, [execution.candidateKey])).rows[0];
  assert.equal(current.lease_id, "candidate-lease-new");
  assert.equal(Number(current.version), execution.version + 1);
}

async function verifyExpiredScanArtifact({ store, query }) {
  const execution = await insertScanFixture(query, "scan-expired", "scan-lease-expired", "e".repeat(64), true);
  const result = await store.writeLateRadarModelArtifact(execution, {
    value: [{ companyName: "expired scan result" }], model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("e".repeat(64)));
  assert.equal(result.ok, true);
  const receipt = (await query(`SELECT terminal_status,task_id,candidate_key,attempt_id
    FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2`,
  [execution.jobId, execution.leaseId])).rows[0];
  assert.deepEqual(receipt, { terminal_status: "expired", task_id: execution.taskId,
    candidate_key: "", attempt_id: execution.jobId });
}

async function verifyRequeuedScanArtifact({ store, query }) {
  const execution = await insertScanFixture(query, "scan-requeued", "scan-lease-old", "f".repeat(64), false);
  await query(`UPDATE wiki_jobs SET status='queued',lease_id='',lease_expires_at=NULL,
    version=version+1,updated_at=clock_timestamp() WHERE id=$1`, [execution.jobId]);
  const result = await store.writeLateRadarModelArtifact(execution, {
    value: [{ companyName: "requeued scan result" }], model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("f".repeat(64)));
  assert.equal(result.ok, true);
  const current = (await query("SELECT status,lease_id FROM wiki_jobs WHERE id=$1", [execution.jobId])).rows[0];
  assert.deepEqual(current, { status: "queued", lease_id: "" });
}

async function verifyPublishedEntryJobArtifacts({ store, query }) {
  const cases = [
    ["classification-job", "company-directory-classification", "1"],
    ["fact-audit-job", "wiki-lint-fact-audit", "2"],
    ["remediation-job", "wiki-lint-remediation", "3"],
    ["ceo-recovery-job", "company-ceo-recovery", "4"],
    ["person-enrichment-job", "person-ceo-enrichment", "5"]
  ];
  for (const [index, [kind, jobType, digit]] of cases.entries()) {
    const execution = await insertPublishedFixture(query, { kind, jobType, suffix: digit,
      requestRevision: digit.repeat(64), expired: index === 0 });
    if (index !== 0) {
      await query(`UPDATE wiki_jobs SET status='failed',lease_id='',lease_expires_at=NULL,
        version=version+1,updated_at=clock_timestamp(),completed_at=clock_timestamp() WHERE id=$1`,
      [execution.jobId]);
    }
    const result = await store.writeLateRadarModelArtifact(execution, {
      value: { kind, text: "late published-entry result" }, model: "fixture-model", usage: {}, warnings: []
    }, artifactOptions(digit.repeat(64)));
    assert.equal(result.ok, true, `${kind}: ${result.error || result.code || "late write failed"}`);
    const receipt = (await query(`SELECT job_type,terminal_status,task_id,candidate_key,entry_id,attempt_id
      FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2`,
    [execution.jobId, execution.leaseId])).rows[0];
    assert.deepEqual(receipt, { job_type: jobType, terminal_status: index === 0 ? "expired" : "failed",
      task_id: execution.taskId, candidate_key: execution.candidateKey,
      entry_id: execution.entryId, attempt_id: execution.jobId });
    const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
      [`${RADAR_MODEL_BUDGET_NAMESPACE}:${execution.taskId}`])).rows[0].data;
    assert.equal(ledger.calls[0].status, "uncertain");
  }
}

async function verifyRelationProjectionArtifacts({ store, query }) {
  const expired = await insertRelationFixture(query, "expired", "6".repeat(64), true);
  const expiredResult = await store.writeLateRadarModelArtifact(expired, {
    value: [{ predicate: "company_offers_product", objectLabel: "Alpha" }],
    model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("6".repeat(64)));
  assert.equal(expiredResult.ok, true, expiredResult.error || expiredResult.code);
  let receipt = (await query(`SELECT job_type,terminal_status,task_id,candidate_key,entry_id,attempt_id
    FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2`,
  [expired.jobId, expired.leaseId])).rows[0];
  assert.deepEqual(receipt, { job_type: "ai_relation_extraction_v1", terminal_status: "expired",
    task_id: expired.taskId, candidate_key: expired.candidateKey,
    entry_id: expired.entryId, attempt_id: expired.jobId });

  const replaced = await insertRelationFixture(query, "replaced", "7".repeat(64), false);
  await query(`UPDATE content_relation_projection_tasks
    SET data=data || jsonb_build_object('executionId','relation-execution-new'),
      lease_expires_at=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp()
    WHERE id=$1`, [replaced.jobId]);
  const replacedResult = await store.writeLateRadarModelArtifact(replaced, {
    value: [{ predicate: "company_offers_product", objectLabel: "Beta" }],
    model: "fixture-model", usage: {}, warnings: []
  }, artifactOptions("7".repeat(64)));
  assert.equal(replacedResult.ok, true, replacedResult.error || replacedResult.code);
  receipt = (await query(`SELECT terminal_status,task_id,candidate_key,entry_id FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [replaced.jobId, replaced.leaseId])).rows[0];
  assert.deepEqual(receipt, { terminal_status: "superseded", task_id: replaced.taskId,
    candidate_key: replaced.candidateKey, entry_id: replaced.entryId });
  const current = (await query(`SELECT status,data->>'executionId' AS execution_id
    FROM content_relation_projection_tasks WHERE id=$1`, [replaced.jobId])).rows[0];
  assert.deepEqual(current, { status: "running", execution_id: "relation-execution-new" });
  for (const execution of [expired, replaced]) {
    const ledger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
      [`${RADAR_MODEL_BUDGET_NAMESPACE}:${execution.taskId}`])).rows[0].data;
    assert.equal(ledger.calls[0].status, "uncertain");
  }
}

async function verifyContentConnectionLateArtifact({ store, query }) {
  const requestRevision = "8".repeat(64), taskId = "late-content-connection";
  const executionId = "late-content-connection-execution", entryId = "late-content-connection-entry";
  const startedAt = Date.now() - 1000;
  const checkpoint = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    requestOutputTokenLimit: 1000, startedAt, calls: [{ id: "reservation-original", attemptId: executionId,
      operation: "content_connection_planning", model: "fixture-model", requestRevision,
      reservedTokens: 1000, status: "reserved", startedAt }] };
  await query(`INSERT INTO content_relation_projection_tasks(
    id,owner_type,owner_id,projector_key,source_revision,status,attempts,data,lease_expires_at,execution_deadline
  ) VALUES($1,'wiki_entry',$2,'content_connection_planner_v1','source-revision','running',1,$3::jsonb,
    clock_timestamp()-interval '1 second',clock_timestamp()+interval '15 minutes')`,
  [taskId, entryId, JSON.stringify({ executionId, localModelBudgetVersion: 1,
    localModelBudgetRevision: 1, localModelBudget: checkpoint })]);
  const task = { id: taskId, ownerType: "wiki_entry", ownerId: entryId, projectorKey: "content_connection_planner_v1" };
  const execution = { taskId, executionId };
  const saved = await store.writeLateProjectionModelArtifact(task, execution, [{ targetEntryId: "target" }],
    artifactOptions(requestRevision));
  assert.equal(saved.ok, true, saved.error || saved.code);
  const row = (await query(`SELECT status,data->'localModelBudget' AS budget FROM content_relation_projection_tasks
    WHERE id=$1`, [taskId])).rows[0];
  assert.equal(row.status, "running");
  assert.equal(row.budget.calls[0].status, "uncertain");
  const receipt = (await query(`SELECT job_type,terminal_status,entry_id FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [taskId, executionId])).rows[0];
  assert.deepEqual(receipt, { job_type: "content_connection_planner_v1", terminal_status: "expired", entry_id: entryId });
}

async function insertRunningFixture(query, suffix, leaseId, requestRevision) {
  const jobId = `job-${suffix}`, taskId = `task-${suffix}`, candidateKey = `candidate-${suffix}`;
  const radarTask = { version: 1, taskId, candidateKey, attemptId: jobId };
  const payload = { origin: "financing_radar", companyName: suffix, radarTask };
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,company_name,data,version)
    VALUES($1,$2,$3::jsonb,1)`, [candidateKey, suffix, JSON.stringify({ companyName: suffix,
    autoIngestTaskId: taskId, autoIngestJobId: jobId })]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,data,version,lease_id,lease_expires_at)
    VALUES($1,'ingest-materials','running',$2::jsonb,$3::jsonb,1,$4,clock_timestamp()+interval '1 minute')`,
  [jobId, JSON.stringify(payload), JSON.stringify({ id: jobId, type: "ingest-materials", status: "running",
    payload, leaseId }), leaseId]);
  const startedAt = Date.now() - 1000;
  const ledger = { version: 1, taskId,
    limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 }, requestOutputTokenLimit: 1000,
    startedAt, calls: [{ id: "reservation-original", attemptId: JSON.stringify([jobId, leaseId]),
      operation: "company_generation", model: "fixture-model", requestRevision,
      reservedTokens: 1000, status: "reserved", startedAt }], operationBudgets: {} };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(
    task_id,namespace,owner_type,owner_id,status,design_version,data,revision
  ) VALUES($1,$2,'radar_candidate',$3,'running','1',$4::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:${taskId}`, RADAR_MODEL_BUDGET_NAMESPACE, candidateKey, JSON.stringify(ledger)]);
  return { jobId, taskId, candidateKey, leaseId };
}

async function insertCandidateWorkFixture(query, candidateKey, leaseId, requestRevision, expired) {
  const taskId = `task-${candidateKey}`, version = 3;
  const data = { companyName: candidateKey, autoIngestTaskId: taskId,
    workflowWork: { leaseId, version } };
  await query(`INSERT INTO wiki_financing_radar_candidates(
    candidate_key,company_name,data,version,lease_id,lease_expires_at,work_checkpoint
  ) VALUES($1,$2,$3::jsonb,$4,$5,clock_timestamp()+$6::double precision*interval '1 millisecond',$7::jsonb)`,
  [candidateKey, candidateKey, JSON.stringify(data), version, leaseId, expired ? -1000 : 60000,
    JSON.stringify({ purpose: "normalize_semantics" })]);
  const startedAt = Date.now() - 1000;
  const ledger = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    requestOutputTokenLimit: 1000, startedAt, calls: [{ id: "reservation-original",
      attemptId: JSON.stringify(["candidate-work", candidateKey, leaseId, version]),
      operation: "company_generation", model: "fixture-model", requestRevision,
      reservedTokens: 1000, status: "reserved", startedAt }], operationBudgets: {} };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(
    task_id,namespace,owner_type,owner_id,status,design_version,data,revision
  ) VALUES($1,$2,'radar_candidate',$3,'running','1',$4::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:${taskId}`, RADAR_MODEL_BUDGET_NAMESPACE, candidateKey, JSON.stringify(ledger)]);
  return { kind: "candidate-work", taskId, candidateKey, leaseId, version };
}

async function insertScanFixture(query, jobId, leaseId, requestRevision, expired) {
  const taskId = radarScanTaskId(jobId), payload = { actor: "fixture", reason: "scheduled" };
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,data,version,lease_id,lease_expires_at)
    VALUES($1,'financing-radar-scan','running',$2::jsonb,$3::jsonb,1,$4,
      clock_timestamp()+$5::double precision*interval '1 millisecond')`,
  [jobId, JSON.stringify(payload), JSON.stringify({ id: jobId, type: "financing-radar-scan",
    status: "running", payload, leaseId }), leaseId, expired ? -1000 : 60000]);
  const startedAt = Date.now() - 1000;
  const ledger = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    requestOutputTokenLimit: 1000, startedAt, calls: [{ id: "reservation-original",
      attemptId: JSON.stringify([jobId, leaseId]), operation: "financing_candidate_extraction",
      model: "fixture-model", requestRevision, reservedTokens: 1000, status: "reserved", startedAt }],
    operationBudgets: {} };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(
    task_id,namespace,owner_type,owner_id,status,design_version,data,revision
  ) VALUES($1,$2,'radar_scan',$3,'running','1',$4::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:${taskId}`, RADAR_MODEL_BUDGET_NAMESPACE, jobId, JSON.stringify(ledger)]);
  return { kind: "scan-job", taskId, jobId, leaseId };
}

async function insertPublishedFixture(query, { kind, jobType, suffix, requestRevision, expired }) {
  const jobId = `published-${suffix}`, leaseId = `published-lease-${suffix}`;
  const entryId = `published-entry-${suffix}`, candidateKey = `published-candidate-${suffix}`;
  const taskId = `published-task-${suffix}`;
  const payload = jobType === "person-ceo-enrichment" ? { companyId: entryId, personId: `person-${suffix}` }
    : { entryId };
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,data,version,lease_id,lease_expires_at)
    VALUES($1,$2,'running',$3::jsonb,$4::jsonb,1,$5,
      clock_timestamp()+$6::double precision*interval '1 millisecond')`,
  [jobId, jobType, JSON.stringify(payload), JSON.stringify({ id: jobId, type: jobType,
    status: "running", payload, leaseId }), leaseId, expired ? -1000 : 60000]);
  const startedAt = Date.now() - 1000;
  const ledger = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    requestOutputTokenLimit: 1000, startedAt, calls: [{ id: "reservation-original",
      attemptId: JSON.stringify([jobId, leaseId]), operation: "company_generation",
      model: "fixture-model", requestRevision, reservedTokens: 1000, status: "reserved", startedAt }],
    operationBudgets: {} };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(
    task_id,namespace,owner_type,owner_id,status,design_version,data,revision
  ) VALUES($1,$2,'radar_candidate',$3,'running','1',$4::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:${taskId}`, RADAR_MODEL_BUDGET_NAMESPACE, candidateKey, JSON.stringify(ledger)]);
  return { kind, taskId, candidateKey, entryId, jobId, leaseId };
}

async function insertRelationFixture(query, suffix, requestRevision, expired) {
  const jobId = `relation-late-${suffix}`, leaseId = `relation-execution-${suffix}`;
  const entryId = `relation-entry-${suffix}`, candidateKey = `relation-candidate-${suffix}`;
  const taskId = `relation-business-task-${suffix}`, startedAt = Date.now() - 1000;
  await query(`INSERT INTO content_relation_projection_tasks(
    id,owner_type,owner_id,projector_key,source_revision,status,attempts,data,lease_expires_at,execution_deadline
  ) VALUES($1,'wiki_entry',$2,'ai_relation_extraction_v1','source-revision','running',1,$3::jsonb,
    clock_timestamp()+$4::double precision*interval '1 millisecond',clock_timestamp()+interval '15 minutes')`,
  [jobId, entryId, JSON.stringify({ executionId: leaseId, modelBudgetVersion: 1 }), expired ? -1000 : 60000]);
  const ledger = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 },
    requestOutputTokenLimit: 1000, startedAt, calls: [{ id: "reservation-original",
      attemptId: JSON.stringify([jobId, leaseId]), operation: "content_relation_extraction",
      model: "fixture-model", requestRevision, reservedTokens: 1000, status: "reserved", startedAt }],
    operationBudgets: {} };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(
    task_id,namespace,owner_type,owner_id,status,design_version,data,revision
  ) VALUES($1,$2,'radar_candidate',$3,'running','1',$4::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:${taskId}`, RADAR_MODEL_BUDGET_NAMESPACE, candidateKey, JSON.stringify(ledger)]);
  return { kind: "relation-projection", taskId, candidateKey, entryId, jobId, leaseId };
}

function artifactOptions(requestKey) {
  return { requestKey, artifactKind: "model-checkpoint-response", inputRevision: requestKey,
    budgetRequestRevision: requestKey, reservationId: "reservation-original",
    metadata: { operation: "company_generation" } };
}

module.exports = { verifyLateExecutionArtifacts };
