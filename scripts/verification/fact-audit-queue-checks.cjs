"use strict";
const { createPostgresFactAuditStatusStore } = require("../../storage/postgres/quality/postgres-fact-audit-status-store.js");
const { presentFactAuditStatus } = require("../../quality/wiki-lint-fact-audit-status.js");
const { createFactAuditReconciliationService } = require("../../quality/wiki-lint-fact-audit-reconciliation-service.js");
const { createPersistentCoordinationLease } = require("../../shared/persistent-coordination-lease.js");
const { createPostgresPipelineCheckpointStore } = require("../../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");
const assert = require("node:assert/strict");
const { createPostgresFactAuditQueueStore, factAuditRetentionSql } = require("../../storage/postgres/quality/postgres-fact-audit-queue-store.js");
const { decideFactAuditQueueAction } = require("../../quality/wiki-lint-fact-audit-queue-policy.js");
async function verifyFactAuditQueue({ query, withClient }) {
  const entryId = "audit-queue-entry";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId, JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: ["audit-queue-source"] })]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('audit-queue-source',$1::jsonb)", [JSON.stringify({ id: "audit-queue-source", parsedText: "evidence" })]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ('audit-queue-candidate',$1::jsonb,'published')",
    [JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: "audit-original-business" })]);
  const store = createPostgresFactAuditQueueStore({ withClient, mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status,
    payload: row.payload, checkpoint: row.checkpoint, result: row.result }) });
  const page = await store.readFactAuditTargets({ limit: 100 });
  assert.ok(page.includes(entryId));
  assert.equal((await store.readFactAuditTargets({ afterEntryId: entryId, limit: 100 })).includes(entryId), false);
  const statusStore = createPostgresFactAuditStatusStore({ query });
  const readStatus = async () => presentFactAuditStatus(await statusStore.readFactAuditStatusSnapshot({ limit: 100 })).items.find(item => item.entryId === entryId);
  assert.equal((await readStatus()).status, "not_scheduled");
  const enqueue = () => store.enqueueFactAuditJob(entryId, { decideNext: decideFactAuditQueueAction });
  const first = await Promise.all([enqueue(), enqueue()]);
  assert.equal(first.filter(item => item.queued).length, 1);
  assert.equal(first.filter(item => item.duplicate).length, 1);
  const root = first.find(item => item.queued).job;
  assert.equal((await readStatus()).status, "queued");
  const statusPage = await statusStore.readFactAuditStatusSnapshot({ afterEntryId: entryId, limit: 1 });
  assert.equal(statusPage.items.some(item => item.entryId === entryId), false);
  // A large result is externalized by the job presenter; dedup uses the durable audit record.
  await query("UPDATE wiki_jobs SET status='completed',result=$2::jsonb WHERE id=$1", [root.id, JSON.stringify({ resultRef: "large-audit-result" })]);
  assert.equal((await enqueue()).code, "FACT_AUDIT_HISTORY_REQUIRED");
  const record = { version: 1, reviewDesignVersion: "wiki-lint-fact-review-v4", jobId: root.id, entryId, inputRevision: root.payload.inputRevision, reviews: [] };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id,namespace,owner_type,owner_id,status,input_revision,design_version,data)
    VALUES ($1,'wiki-lint-fact-audit-result-v1','entry',$2,'completed',$3,'1',$4::jsonb)`,
  [`wiki-lint-fact-audit-result-v1:${root.id}`, entryId, root.payload.inputRevision, JSON.stringify(record)]);
  const completed = await enqueue();
  assert.equal(completed.queued, false);
  assert.equal(completed.reason, "completed");
  assert.equal((await readStatus()).status, "completed");
  assert.equal((await readStatus()).currentInputVerified, false);
  const eligible = () => query(`SELECT id FROM wiki_jobs WHERE id=$1 AND ${factAuditRetentionSql().replaceAll('$5', '$2')}`, [root.id, new Date().toISOString()]);
  assert.equal((await eligible()).rowCount, 0);
  await query("UPDATE wiki_jobs SET status='failed',checkpoint=$2::jsonb WHERE id=$1", [root.id, JSON.stringify({ wikiLintFactReview: { saved: true }, unrelated: "discard" })]);
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"changed\"'::jsonb) WHERE id='audit-queue-source'");
  assert.equal((await readStatus()).status, "failed");
  const second = await Promise.all([enqueue(), enqueue()]);
  assert.equal(second.filter(item => item.queued).length, 1);
  const child = second.find(item => item.queued).job;
  assert.equal((await readStatus()).status, "waiting");
  assert.equal(child.payload.attempt, 2);
  assert.equal(child.payload.retryDeadline, root.payload.retryDeadline);
  assert.notEqual(child.payload.inputRevision, root.payload.inputRevision);
  assert.deepEqual(child.checkpoint, { wikiLintFactReview: { saved: true } });
  await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [child.id]);
  const third = await enqueue();
  assert.equal(third.job.payload.attempt, 3);
  await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [third.job.id]);
  assert.equal((await enqueue()).reason, "retry_exhausted");
  await query("DELETE FROM wiki_jobs WHERE id=$1", [third.job.id]);
  assert.equal((await enqueue()).code, "FACT_AUDIT_HISTORY_REQUIRED");
  assert.equal((await readStatus()).reason, "history_required");
  await query("UPDATE wiki_jobs SET payload=jsonb_set(payload,'{retryDeadline}','\"2000-01-01T00:00:00.000Z\"'::jsonb) WHERE id=$1", [root.id]);
  assert.equal((await eligible()).rowCount, 1);
  await query("UPDATE wiki_jobs SET payload=jsonb_set(payload,'{retryDeadline}','\"unknown\"'::jsonb) WHERE id=$1", [root.id]);
  assert.equal((await eligible()).rowCount, 0);
  // An unchanged body reviewed by the old text-only design must consume an existing
  // retry, rather than being reported complete or granted a fresh chain.
  const legacyEntryId = `${entryId}-legacy`;
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [legacyEntryId,
    JSON.stringify({ id: legacyEntryId, type: "公司", status: "已发布", sourceIds: ["audit-queue-source"] })]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [legacyEntryId, JSON.stringify({ autoIngestEntryId: legacyEntryId, autoIngestTaskId: "legacy-original-business" })]);
  const legacyEnqueue = () => store.enqueueFactAuditJob(legacyEntryId, { decideNext: decideFactAuditQueueAction });
  const legacyRoot = (await legacyEnqueue()).job;
  const legacyRecord = { version: 1, reviewDesignVersion: "wiki-lint-fact-review-v2", jobId: legacyRoot.id,
    entryId: legacyEntryId, inputRevision: legacyRoot.payload.inputRevision, sourceIds: ["audit-queue-source"],
    reviews: [{ entryId: legacyEntryId, hasConflict: false, conflicts: [] }] };
  await query("UPDATE wiki_jobs SET status='completed' WHERE id=$1", [legacyRoot.id]);
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id,namespace,owner_type,owner_id,status,input_revision,design_version,data)
    VALUES ($1,'wiki-lint-fact-audit-result-v1','entry',$2,'completed',$3,'1',$4::jsonb)`,
  [`wiki-lint-fact-audit-result-v1:${legacyRoot.id}`, legacyEntryId, legacyRoot.payload.inputRevision, JSON.stringify(legacyRecord)]);
  const legacyStatus = presentFactAuditStatus(await statusStore.readFactAuditStatusSnapshot({ limit: 100 })).items.find(item => item.entryId === legacyEntryId);
  assert.equal(legacyStatus.status, "waiting"); assert.equal(legacyStatus.reason, "review_design_changed");
  const upgraded = (await legacyEnqueue()).job;
  assert.equal(upgraded.payload.attempt, 2);
  assert.equal(upgraded.payload.inputRevision, legacyRoot.payload.inputRevision);
  assert.equal(upgraded.payload.retryDeadline, legacyRoot.payload.retryDeadline);
  assert.equal(upgraded.payload.businessTaskId, legacyRoot.payload.businessTaskId);
  const coordinationStore = { ...store, ...createPostgresPipelineCheckpointStore({ query }) };
  const makeReconciler = () => createFactAuditReconciliationService({ store: coordinationStore, batchSize: 100,
    lease: createPersistentCoordinationLease({ store: coordinationStore, namespace: "fact-audit-reconciliation-v1" }) });
  const runs = await Promise.all([makeReconciler().runIfDue(), makeReconciler().runIfDue()]);
  assert.equal(runs.filter(result => result.scanned > 0).length, 1);
  const savedCursor = await coordinationStore.readPipelineCheckpoint("fact-audit-reconciliation-v1:published");
  assert.equal(savedCursor.version, 1);
  assert.equal(savedCursor.lastBatch.outcomes.find(item => item.entryId === entryId).code, "FACT_AUDIT_HISTORY_REQUIRED");
  assert.equal((await makeReconciler().runIfDue()).reason, "not_due");
}
module.exports = { verifyFactAuditQueue };
