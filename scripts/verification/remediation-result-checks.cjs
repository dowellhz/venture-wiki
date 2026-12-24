"use strict";
const assert = require("node:assert/strict");
const { projectRemediationRecheck } = require("../../quality/wiki-lint-remediation-recheck.js");
const { createPostgresRemediationResultStore } = require("../../storage/postgres/quality/postgres-remediation-result-store.js");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideRemediationQueueAction, REMEDIATION_RESULT_NAMESPACE: NS } = require("../../quality/wiki-lint-remediation-queue-policy.js");
const { createWikiLintRemediationRuntime } = require("../wiki-lint-remediation-runtime.js");
const { createIngestWorkerService } = require("../../ingest/ingest-worker-service.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { remediationChainKey } = require("../../quality/wiki-lint-remediation-chain.js");

async function verifyRemediationResults({ query, withClient, options }) {
  const entry = { id: "repair-result-entry", type: "公司", status: "已发布", summary: "original body", sourceIds: ["repair-result-source"] };
  const finding = { id: "repair-result-finding", targetType: "entry", targetId: entry.id, status: "open", category: "thin_company_intro" };
  const source = { id: "repair-result-source", parsedText: "original evidence" };
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entry.id, JSON.stringify(entry)]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ($1,$2::jsonb)", [source.id, JSON.stringify(source)]);
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [finding.id, JSON.stringify(finding)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ('repair-result-candidate',$1::jsonb,'published')",
    [JSON.stringify({ autoIngestEntryId: entry.id, autoIngestTaskId: "repair-result-business" })]);
  const queues = createPostgresRemediationQueueStore({ withClient, mapJobRow: row => ({ id: row.id, type: row.job_type,
    status: row.status, payload: row.payload, checkpoint: row.checkpoint, result: row.result }) });
  const enqueue = () => queues.enqueueRemediationJob({ entryId: entry.id, findingId: finding.id, targetField: "summary" }, { decideNext: decideRemediationQueueAction });
  const job = (await enqueue()).job;
  await query("UPDATE wiki_jobs SET status='running',lease_id='owner',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [job.id]);
  let delay = false;
  let writes = 0;
  const store = createPostgresRemediationResultStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (delay && sql.includes("INSERT INTO wiki_pipeline_stage_checkpoints")) await client.query("SELECT pg_sleep(0.6)");
    return result;
  } })), prepareEntryForStorage: async value => ({ entry: value }),
  upsertEntryWithClient: async (tx, value) => { writes++; return upsertEntryWithClient(tx, value, options); } });
  const expectedSnapshot = await store.readRemediationSnapshot({ entryId: entry.id, findingId: finding.id });
  const input = { jobId: job.id, executionLease: { jobId: job.id, leaseId: "owner" }, targetField: "summary", expectedSnapshot,
    entry: { ...entry, summary: "repaired body" }, finding: { ...finding, updatedAt: new Date().toISOString(), detail: { remediationApplied: { requiresReaudit: true } } },
    execution: { id: "repair-result-execution", findingId: finding.id, targetId: entry.id, targetField: "summary", category: finding.category,
      status: "succeeded", stage: "applied", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() },
    entryChanged: true, outcome: { ok: true, applied: true, requiresReaudit: true } };
  const assertUnchanged = async () => {
    assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data, entry);
    assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [finding.id])).rows[0].data, finding);
    assert.equal(await store.readRemediationResult(job.id), null);
  };
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"changed\"'::jsonb) WHERE id=$1", [source.id]);
  assert.equal((await store.persistRemediationResult(input)).code, "REMEDIATION_INPUT_CONFLICT");
  assert.equal(writes, 0);
  await query("UPDATE wiki_sources_core SET data=$2::jsonb WHERE id=$1", [source.id, JSON.stringify(source)]);
  await query("INSERT INTO wiki_lint_executions (id,data) VALUES ('repair-result-execution','{}'::jsonb)");
  assert.equal((await store.persistRemediationResult(input)).code, "LINT_REPAIR_FINDING_CONFLICT");
  await assertUnchanged();
  await query("DELETE FROM wiki_lint_executions WHERE id='repair-result-execution'");
  delay = true;
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '400 milliseconds' WHERE id=$1", [job.id]);
  const beforeLease = writes;
  assert.equal((await store.persistRemediationResult(input)).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(writes, beforeLease + 1, "lease expires after the body write");
  await assertUnchanged();
  const deadline = new Date(Date.now() + 400).toISOString();
  const chainKey = remediationChainKey(job.payload);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 minute',payload=jsonb_set(payload,'{retryDeadline}',to_jsonb($2::text)) WHERE id=$1", [job.id, deadline]);
  await query("UPDATE wiki_app_state SET value=jsonb_set(value,'{retryDeadline}',to_jsonb($2::text)) WHERE key=$1", [chainKey, deadline]);
  const beforeDeadline = writes;
  assert.equal((await store.persistRemediationResult(input)).code, "REMEDIATION_DEADLINE_EXCEEDED");
  assert.equal(writes, beforeDeadline + 1, "deadline expires after the body write");
  await assertUnchanged();
  await query("UPDATE wiki_jobs SET payload=$2::jsonb WHERE id=$1", [job.id, JSON.stringify(job.payload)]);
  await query("UPDATE wiki_app_state SET value=jsonb_set(value,'{retryDeadline}',to_jsonb($2::text)) WHERE key=$1", [chainKey, job.payload.retryDeadline]);
  delay = false;
  projectRemediationRecheck(input, expectedSnapshot.sources, { now: () => new Date().toISOString() });
  assert.equal(input.outcome.recheckStatus, "remaining");
  const saved = await store.persistRemediationResult(input);
  assert.equal(saved.ok, true, saved.error);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "repaired body");
  assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [finding.id])).rows[0].data, input.finding);
  assert.equal((await query("SELECT id FROM wiki_lint_executions WHERE id='repair-result-execution'")).rowCount, 1);
  assert.equal((await query("SELECT status FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`${NS}:${job.id}`])).rows[0].status, "completed");
  const priorWrites = writes;
  assert.equal((await store.persistRemediationResult(input)).duplicate, true);
  assert.equal(writes, priorWrites);
  assert.equal((await store.persistRemediationResult({ ...input, execution: { ...input.execution, status: "failed" } })).code, "REMEDIATION_RESULT_CONFLICT");
  const mustNotRun = async () => assert.fail("committed repair must not rerun model or write after restart");
  const runtime = createWikiLintRemediationRuntime({ store: { readRemediationResult: store.readRemediationResult,
    readRemediationSnapshot: mustNotRun, persistRemediationResult: mustNotRun }, getResearchRuntime: mustNotRun,
    budgetRuntime: { prepareRemediation: mustNotRun }, patchGeneratorService: { generatePatch: mustNotRun },
    now: () => Date.parse(job.payload.retryDeadline) + 1 });
  const worker = createIngestWorkerService({ lifecycle: {}, persistentJobStore: {}, wikiLintRemediationJobService: runtime });
  const resumed = await worker.createRunner(job)({ executionLease: input.executionLease, checkpoint: mustNotRun });
  assert.equal(resumed.duplicate, true);
  assert.equal(resumed.applied, true);
  assert.equal(resumed.recheckStatus, "remaining");
  assert.equal(resumed.requiresReaudit, false);
  assert.deepEqual(resumed.record, saved.record);
  await query("UPDATE wiki_pipeline_stage_checkpoints SET owner_id='wrong-owner' WHERE task_id=$1", [`${NS}:${job.id}`]);
  await assert.rejects(store.readRemediationResult(job.id), { code: "REMEDIATION_RESULT_CONFLICT" });
  await query("UPDATE wiki_pipeline_stage_checkpoints SET owner_id=$2 WHERE task_id=$1", [`${NS}:${job.id}`, entry.id]);
  assert.deepEqual(await store.readRemediationResult(job.id), saved.record);
  assert.equal(writes, priorWrites, "replay and invalid metadata do not write the body or consume a new attempt");
  await query("UPDATE wiki_jobs SET status='completed',result=$2::jsonb WHERE id=$1", [job.id, JSON.stringify({ resultRef: "externalized" })]);
  assert.equal((await enqueue()).reason, "completed", "dedup compares the actual post-write body and finding");
}
module.exports = { verifyRemediationResults };
