"use strict";
const assert = require("node:assert/strict");
const { createPostgresFactAuditQueueStore } = require("../../storage/postgres/quality/postgres-fact-audit-queue-store.js");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideFactAuditQueueAction } = require("../../quality/wiki-lint-fact-audit-queue-policy.js");
const { decideRemediationQueueAction } = require("../../quality/wiki-lint-remediation-queue-policy.js");
async function verifyLintCoordinationDispatch({ query, withClient }) {
  for (const repair of [false, true]) {
    const entryId = `coordinator-${repair}`, sourceId = `${entryId}-source`, findingId = `${entryId}-finding`;
    const namespace = repair ? "remediation-reconciliation-v1" : "fact-audit-reconciliation-v1";
    const key = repair ? "open-findings" : "published";
    const taskId = `${namespace}:${key}`;
    const coordinationLease = { taskId, leaseId: "owner" };
    await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId,
      JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: [sourceId], summary: "preserved body" })]);
    await query("INSERT INTO wiki_sources_core (id,data) VALUES ($1,$2::jsonb)", [sourceId, JSON.stringify({ id: sourceId, parsedText: "evidence" })]);
    await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [findingId,
      JSON.stringify({ id: findingId, targetId: entryId, targetType: "entry", status: "open", category: "citation_missing" })]);
    await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
      [entryId, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: `${entryId}-business` })]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints (task_id,namespace,owner_type,owner_id,status,data,lease_id,lease_expires_at)
      VALUES ($1,$2,'coordination',$3,'running','{}','owner',clock_timestamp()-interval '1 second')`, [taskId, namespace, key]);
    let delay = false, markerWrites = 0;
    const factory = repair ? createPostgresRemediationQueueStore : createPostgresFactAuditQueueStore;
    const store = factory({ mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status, payload: row.payload }),
      withClient: fn => withClient(client => fn({ query: async (sql, params) => {
        const result = await client.query(sql, params);
        if (sql.startsWith("UPDATE wiki_app_state SET value")) { markerWrites++; if (delay) await client.query("SELECT pg_sleep(0.6)"); }
        return result;
      } })) });
    const run = () => repair ? store.enqueueRemediationJob({ entryId, findingId, targetField: "citations" },
      { decideNext: decideRemediationQueueAction, coordinationLease })
      : store.enqueueFactAuditJob(entryId, { decideNext: decideFactAuditQueueAction, coordinationLease });
    const count = async () => (await query("SELECT count(*)::int AS n FROM wiki_jobs WHERE payload->>'entryId'=$1", [entryId])).rows[0].n;
    assert.equal((await run()).code, "LINT_RECONCILIATION_LEASE_LOST");
    assert.equal(await count(), 0);
    await query("UPDATE wiki_pipeline_stage_checkpoints SET lease_expires_at=clock_timestamp()+interval '400 milliseconds' WHERE task_id=$1", [taskId]);
    delay = true;
    assert.equal((await run()).code, "LINT_RECONCILIATION_LEASE_LOST");
    assert.equal(markerWrites, 1);
    assert.equal(await count(), 0);
    assert.equal((await query("SELECT key FROM wiki_app_state WHERE value->>'entryId'=$1", [entryId])).rowCount, 0);
    delay = false;
    await query("UPDATE wiki_pipeline_stage_checkpoints SET lease_expires_at=clock_timestamp()+interval '1 minute' WHERE task_id=$1", [taskId]);
    assert.equal((await run()).queued, true);
    assert.equal((await run()).duplicate, true);
    await query("UPDATE wiki_pipeline_stage_checkpoints SET lease_id='successor' WHERE task_id=$1", [taskId]);
    assert.equal((await run()).code, "LINT_RECONCILIATION_LEASE_LOST");
    assert.equal(await count(), 1);
    assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0].data.summary, "preserved body");
    await query("DELETE FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [taskId]);
  }
}
module.exports = { verifyLintCoordinationDispatch };
