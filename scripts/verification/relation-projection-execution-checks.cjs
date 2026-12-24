"use strict";
const assert = require("node:assert/strict");
const { createPostgresRelationProjectionTaskRepository } = require("../../storage/postgres/content-relation/postgres-relation-projection-task-repository.js");

async function verifyRelationProjectionExecution({ query, withClient }) {
  const repository = createPostgresRelationProjectionTaskRepository({ postgresWikiStore: { query, withClient } });
  const entryId = "relation-execution-company";
  await query(`INSERT INTO wiki_entries (id, entry_type, status, content_hash, updated_at, data)
    VALUES ($1, '公司', '已发布', 'revision-1', clock_timestamp(), $2::jsonb)`,
  [entryId, JSON.stringify({ id: entryId, type: "公司", status: "已发布", content: "preserved body" })]);
  const enqueue = () => repository.enqueueMissingEntryExtractionTasks({ extractorVersion: "execution-check", limit: 5000 });
  await enqueue();
  const taskRow = async () => (await query(`SELECT * FROM content_relation_projection_tasks
    WHERE owner_id=$1 AND projector_key='ai_relation_extraction_v1'`, [entryId])).rows[0];
  let task = await taskRow();
  assert.equal(task.status, "pending");
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE id=$1", [task.id]);
  const waiting = await taskRow();
  await enqueue();
  assert.deepEqual(await taskRow(), waiting, "reconciliation must not bring delayed pending work forward");
  const futureClock = await repository.claimProjectionTasks({ limit: 50, now: new Date("2099-01-01") });
  assert.equal(futureClock.some(row => row.id === task.id), false, "client clock cannot bypass database due time");
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [task.id]);
  const batches = await Promise.all([repository.claimProjectionTasks({ limit: 50 }), repository.claimProjectionTasks({ limit: 50 })]);
  const claims = batches.flat().filter(row => row.id === task.id);
  assert.equal(claims.length, 1);
  const first = claims[0];
  assert.ok(first.data.executionId);
  const running = await taskRow();
  await enqueue();
  assert.deepEqual(await taskRow(), running, "reconciliation must not steal a running task");
  await query("UPDATE wiki_entries SET content_hash='revision-2', updated_at=clock_timestamp() WHERE id=$1", [entryId]);
  const direct = await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: entryId,
    projectorKey: "ai_relation_extraction_v1", sourceRevision: "revision-2", requeueCompleted: true });
  assert.equal(direct.deduplicated, true);
  await enqueue();
  assert.deepEqual(await taskRow(), running, "changed input cannot replace a live claim");
  assert.equal((await repository.failProjectionTask(task.id, { executionId: first.data.executionId,
    error: "transient", nextAttemptAt: new Date(Date.now()+3600000).toISOString() })).ok, true);
  const failed = await taskRow();
  await enqueue();
  assert.deepEqual(await taskRow(), failed, "failed task retains its backoff and attempt even across input changes");
  assert.equal((await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: entryId,
    projectorKey: "ai_relation_extraction_v1", sourceRevision: "revision-2" })).deduplicated, true);
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [task.id]);
  const second = (await repository.claimProjectionTasks({ limit: 50 })).find(row => row.id === task.id);
  assert.equal(second.attempts, 2);
  assert.notEqual(second.data.executionId, first.data.executionId);
  const newer = await taskRow();
  assert.equal((await repository.completeProjectionTask(task.id, { executionId: first.data.executionId })).ok, false);
  assert.equal((await repository.failProjectionTask(task.id, { executionId: first.data.executionId, terminal: true })).ok, false);
  assert.deepEqual(await taskRow(), newer, "stale completion and failure cannot change the new claim");
  assert.equal((await repository.completeProjectionTask(task.id, { executionId: second.data.executionId })).ok, true);
  await enqueue();
  task = await taskRow();
  assert.equal(task.status, "pending", "latest revision is eventually scheduled after the active execution finishes");
  assert.equal(task.source_revision, "revision-2");
  const third = (await repository.claimProjectionTasks({ limit: 50 })).find(row => row.id === task.id);
  assert.equal((await repository.failProjectionTask(task.id, { executionId: third.data.executionId, terminal: true })).ok, true);
  const terminal = await taskRow();
  await enqueue();
  assert.deepEqual(await taskRow(), terminal, "same-input terminal work cannot be revived by reconciliation");
  assert.equal((await query("SELECT data->>'content' AS body FROM wiki_entries WHERE id=$1", [entryId])).rows[0].body, "preserved body");
}
module.exports = { verifyRelationProjectionExecution };
