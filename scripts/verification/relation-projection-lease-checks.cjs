"use strict";
const assert = require("node:assert/strict");
const { createPostgresContentRelationRepository } = require("../../storage/postgres/content-relation/postgres-content-relation-repository.js");
const { withRelationExecutionTransaction } = require("../../storage/postgres/content-relation/postgres-relation-execution-guard.js");

async function verifyRelationProjectionLease({ query, withClient }) {
  const store = { query, withClient };
  const repository = createPostgresContentRelationRepository({ postgresWikiStore: store });
  const entryId = "relation-lease-company";
  const updatedAt = "2026-09-29T00:00:00.000Z";
  await query(`INSERT INTO wiki_entries (id, entry_type, status, updated_at, data)
    VALUES ($1, '公司', '已发布', $2, $3::jsonb)`, [entryId, updatedAt, JSON.stringify({ content: "body" })]);
  const queued = await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: entryId,
    projectorKey: "ai_relation_extraction_v1", sourceRevision: "lease-source" });
  const id = queued.task.id;
  const read = async () => (await query("SELECT * FROM content_relation_projection_tasks WHERE id=$1", [id])).rows[0];
  const claim = async () => (await repository.claimProjectionTasks({ limit: 50 })).find(row => row.id === id);
  const old = await claim();
  const target = { ownerType: "wiki_entry", ownerId: entryId, projectorKey: "ai_relation_extraction_v1",
    ownerUpdatedAt: updatedAt, sourceRevision: "lease-source" };
  const oldExecution = { taskId: id, executionId: old.data.executionId };
  await query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
  assert.equal((await repository.renewProjectionTask(id, oldExecution)).ok, false, "expired owner cannot resurrect its lease");
  const next = await claim();
  assert.equal(next.attempts, 2);
  assert.notEqual(next.data.executionId, old.data.executionId);
  const relationExecution = { taskId: id, executionId: next.data.executionId };
  assert.equal((await repository.saveCandidates([], { ...target, relationExecution: oldExecution })).ok, false);
  assert.equal((await repository.retractStaleProjectionAssertions({ ...target, relationExecution: oldExecution })).ok, false);
  assert.equal((await repository.recordProjectionRun({ ...target, relationExecution: oldExecution })).ok, false);
  assert.equal((await repository.replaceProjection({ ...target, relationExecution: oldExecution })).ok, false);
  assert.equal((await repository.recordProjectionRun({ ...target, relationExecution })).ok, true);
  await query("UPDATE wiki_entries SET updated_at=updated_at+interval '1 second' WHERE id=$1", [entryId]);
  assert.equal((await repository.saveCandidates([], { ...target, relationExecution })).ok, false, "changed source rejected");
  await query("UPDATE wiki_entries SET updated_at=$2 WHERE id=$1", [entryId, updatedAt]);

  const afterWrite = await withRelationExecutionTransaction(store, relationExecution, target, async tx => {
    await tx.query("UPDATE wiki_entries SET data=data || '{\"probe\":true}'::jsonb WHERE id=$1", [entryId]);
    await tx.query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    return { ok: true };
  });
  assert.equal(afterWrite.ok, false);
  assert.equal((await query("SELECT data ? 'probe' AS probe FROM wiki_entries WHERE id=$1", [entryId])).rows[0].probe, false);
  assert.equal((await repository.renewProjectionTask(id, relationExecution)).ok, true, "post-write rejection rolled back the whole transaction");

  const blocker = await withClient(async tx => {
    // Keep this connection alive while the pending mutation waits on an observed row lock.
    let pending;
    await tx.query("BEGIN");
    try {
      await tx.query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()+interval '1 second' WHERE id=$1", [id]);
      // COMMIT establishes the short lease, then a separate row lock makes the mutation wait.
      await tx.query("COMMIT");
      await tx.query("BEGIN");
      await tx.query("SELECT id FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE", [id]);
      pending = repository.completeProjectionTask(id, { executionId: relationExecution.executionId });
      let observed = false;
      for (let i = 0; i < 100; i += 1) {
        const waiting = await query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND query LIKE '%execution_owner%' AND query LIKE '%content_relation_projection_tasks%'`);
        if (waiting.rows.length) { observed = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(observed, true);
      await tx.query("SELECT pg_sleep(1.1)");
    } finally { await tx.query("ROLLBACK"); }
    return pending;
  });
  assert.equal(blocker.ok, false, "terminal mutation checks database time after acquiring its row lock");
  assert.equal((await read()).status, "running");
  await query("UPDATE content_relation_projection_tasks SET attempts=5 WHERE id=$1", [id]);
  assert.equal(await claim(), undefined);
  assert.equal((await read()).status, "dead_letter", "crash loop exhausts its bounded execution attempts");
  assert.equal((await query("SELECT data->>'content' AS body FROM wiki_entries WHERE id=$1", [entryId])).rows[0].body, "body");
}
module.exports = { verifyRelationProjectionLease };
