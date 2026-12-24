"use strict";
const assert = require("node:assert/strict");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideRemediationQueueAction } = require("../../quality/wiki-lint-remediation-queue-policy.js");
const { remediationChainKey } = require("../../quality/wiki-lint-remediation-chain.js");

async function verifyRemediationDispatch({ query, withClient }) {
  const entryId = "repair-dispatch-entry", findingId = "repair-dispatch-finding", parentId = "z-repair-dispatch-parent";
  const command = { entryId, findingId, targetField: "citations" };
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId,
    JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: ["repair-dispatch-source"], summary: "retained body" })]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('repair-dispatch-source',$1::jsonb)", [JSON.stringify({ id: "repair-dispatch-source", parsedText: "evidence" })]);
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [findingId,
    JSON.stringify({ id: findingId, targetId: entryId, targetType: "entry", status: "open", category: "citation_missing" })]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [entryId, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: "dispatch-business", autoIngestJobId: parentId })]);
  await query("INSERT INTO wiki_jobs (id,job_type,status,payload,lease_id,lease_expires_at) VALUES ($1,'wiki-lint','cancelled',$2::jsonb,'owner',clock_timestamp()+interval '1 minute')",
    [parentId, JSON.stringify({ entryIds: [entryId] })]);
  let delay = false, markerWrites = 0;
  const store = createPostgresRemediationQueueStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (sql.startsWith("UPDATE wiki_app_state SET value")) { markerWrites++; if (delay) await client.query("SELECT pg_sleep(0.6)"); }
    return result;
  } })), mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status, payload: row.payload, checkpoint: row.checkpoint }) });
  const run = (leaseId = "owner") => store.enqueueRemediationJob(command, { decideNext: decideRemediationQueueAction, executionLease: { jobId: parentId, leaseId } });
  const noChild = async () => {
    assert.equal((await query("SELECT id FROM wiki_jobs WHERE job_type='wiki-lint-remediation' AND payload->>'entryId'=$1", [entryId])).rowCount, 0);
    assert.equal((await query("SELECT key FROM wiki_app_state WHERE key=$1", [remediationChainKey(command)])).rowCount, 0);
    assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0].data.summary, "retained body");
  };
  assert.equal((await run()).code, "JOB_EXECUTION_LEASE_LOST");
  await noChild();
  await query("UPDATE wiki_jobs SET status='running',job_type='wiki-lint-remediation' WHERE id=$1", [parentId]);
  assert.equal((await run()).code, "REMEDIATION_DISPATCH_OWNER_REQUIRED");
  await query("UPDATE wiki_jobs SET job_type='wiki-lint',lease_expires_at=clock_timestamp()+interval '400 milliseconds' WHERE id=$1", [parentId]);
  delay = true;
  assert.equal((await run()).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(markerWrites, 1, "the parent expires after child and marker writes");
  await noChild();
  delay = false;
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [parentId]);
  const admitted = await run();
  assert.equal(admitted.queued, true);
  assert.equal(admitted.job.payload.dispatchParentJobId, parentId);
  assert.equal((await run()).reason, "already_queued", "lost response must not create another child");
  await query("UPDATE wiki_jobs SET lease_id='successor' WHERE id=$1", [parentId]);
  assert.equal((await run()).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal((await run("successor")).job.id, admitted.job.id);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE job_type='wiki-lint-remediation' AND payload->>'entryId'=$1", [entryId])).rowCount, 1);
  // Mixed cancellation must wait on the parent before holding the child lock.
  // Otherwise it can deadlock with parent -> marker -> child queue handoff.
  let cancellation;
  await withClient(holder => withTransaction(holder, async tx => {
    await tx.query("SELECT id FROM wiki_jobs WHERE id=$1 FOR UPDATE", [parentId]);
    let started;
    const waiting = new Promise(resolve => { started = resolve; });
    const cancellations = createPostgresJobStore({ query, withClient: fn => withClient(async client => {
      const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      return fn({ query: (sql, params) => {
        const pending = client.query(sql, params);
        if (sql.startsWith("SELECT id, status")) started(pid);
        return pending;
      } });
    }) });
    cancellation = cancellations.cancelJobsByIds([admitted.job.id, parentId], { expectedStatuses: [] }).then(
      result => ({ result }), error => ({ error }));
    const pid = await waiting;
    let observed = false;
    for (let index = 0; index < 100 && !observed; index++) {
      observed = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
      if (!observed) await query("SELECT pg_sleep(0.01)");
    }
    assert.equal(observed, true, "observe the cancellation actually waiting on a lock");
    await withClient(probe => withTransaction(probe, async connection => {
      await connection.query("SET LOCAL lock_timeout='100ms'");
      await connection.query("SELECT id FROM wiki_jobs WHERE id=$1 FOR UPDATE", [admitted.job.id]);
    }));
  }));
  const cancelled = await cancellation;
  if (cancelled.error) throw cancelled.error;
  assert.equal(cancelled.result.changed, 0);
}
module.exports = { verifyRemediationDispatch };
