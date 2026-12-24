"use strict";
const { createPostgresRemediationStatusStore } = require("../../storage/postgres/quality/postgres-remediation-status-store.js");
const { presentRemediationStatus } = require("../../quality/wiki-lint-remediation-status.js");
const assert = require("node:assert/strict");
const { createPostgresRemediationTargetStore } = require("../../storage/postgres/quality/postgres-remediation-target-store.js");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { createPostgresFactAuditStore } = require("../../storage/postgres/quality/postgres-fact-audit-store.js");
const { createPostgresPipelineCheckpointStore } = require("../../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");
const { createPersistentCoordinationLease } = require("../../shared/persistent-coordination-lease.js");
const { createWikiLintRemediationRoutingService } = require("../../quality/wiki-lint-remediation-routing-service.js");
const { createRemediationReconciliationService, NAMESPACE } = require("../../quality/wiki-lint-remediation-reconciliation-service.js");
async function verifyRemediationReconciliation({ query, withClient }) {
  for (const id of ["!repair-cycle-a", "!repair-cycle-b", "!0-ordinary", "!0-draft", "!0-resolved"]) {
    const ordinary = id === "!0-ordinary", draft = id === "!0-draft", resolved = id === "!0-resolved";
    await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [id,
      JSON.stringify({ id, type: "公司", status: draft ? "草稿" : "已发布", sourceIds: [`${id}-source`], summary: "preserved body" })]);
    await query("INSERT INTO wiki_sources_core (id,data) VALUES ($1,$2::jsonb)", [`${id}-source`, JSON.stringify({ id: `${id}-source`, parsedText: "source evidence" })]);
    await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,$2,$3::jsonb)", [id, resolved ? "resolved" : "open",
      JSON.stringify({ id, targetId: id, targetType: "entry", status: resolved ? "resolved" : "open", category: "citation_missing" })]);
    if (!ordinary) await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
      [id, JSON.stringify({ autoIngestEntryId: id, autoIngestTaskId: `${id}-original` })]);
  }
  const store = { ...createPostgresRemediationTargetStore({ query }), ...createPostgresPipelineCheckpointStore({ query }),
    ...createPostgresFactAuditStore({ withClient }), ...createPostgresRemediationQueueStore({ withClient,
      mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status, payload: row.payload, checkpoint: row.checkpoint, result: row.result }) }) };
  assert.deepEqual(await store.readRemediationTargets({ limit: 2 }), ["!repair-cycle-a", "!repair-cycle-b"]);
  const cfg = (await query("SELECT value FROM wiki_app_state WHERE key='lintConfig'")).rows[0];
  const configure = enabled => query("INSERT INTO wiki_app_state (key,value) VALUES ('lintConfig',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [JSON.stringify({ remediationEnabled: enabled })]);
  const statusStore = createPostgresRemediationStatusStore({ query });
  const status = async () => presentRemediationStatus(await statusStore.readRemediationStatusSnapshot({ limit: 20 }));
  const firstTask = page => page.items.find(item => item.findingId === "!repair-cycle-a").tasks[0];
  let at = Date.now();
  const create = () => createRemediationReconciliationService({ store, routingService: createWikiLintRemediationRoutingService({ store }),
    lease: createPersistentCoordinationLease({ store, namespace: NAMESPACE }), batchSize: 1, intervalMs: 1000, now: () => at });
  try {
    await configure(false);
    assert.equal((await create().runIfDue()).reason, "disabled");
    assert.equal(firstTask(await status()).reason, "automation_disabled");
    assert.equal(await store.readPipelineCheckpoint(`${NAMESPACE}:open-findings`), null);
    await configure(true);
    const first = await create().runIfDue();
    assert.equal(first.queued, 1, JSON.stringify(first));
    assert.equal(firstTask(await status()).status, "queued");
    assert.equal((await store.readPipelineCheckpoint(`${NAMESPACE}:open-findings`)).afterFindingId, "!repair-cycle-a");
    assert.equal((await create().runIfDue()).reason, "not_due");
    at += 1000;
    assert.equal((await create().runIfDue()).queued, 1);
    assert.equal((await store.readPipelineCheckpoint(`${NAMESPACE}:open-findings`)).afterFindingId, "!repair-cycle-b");
    const rows = (await query("SELECT payload FROM wiki_jobs WHERE payload->>'entryId'=ANY($1::text[]) ORDER BY id", [["!repair-cycle-a", "!repair-cycle-b"]])).rows;
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.payload.attempt === 1 && row.payload.businessTaskId.endsWith("-original")));
    const next = await statusStore.readRemediationStatusSnapshot({ afterFindingId: "!repair-cycle-a", limit: 1 });
    assert.equal(next.items[0].findingId, "!repair-cycle-b");
    await query("UPDATE wiki_jobs SET status='failed',result=$1::jsonb,error='original budget exhausted' WHERE payload->>'entryId'='!repair-cycle-a'",
      [JSON.stringify({ code: "MODEL_BUDGET_EXHAUSTED" })]);
    const blocked = firstTask(await status());
    assert.equal(blocked.reason, "budget_or_identity_blocked");
    assert.equal(blocked.error, "original budget exhausted");
    assert.equal(blocked.attempt, 1);
    assert.equal(blocked.nextAction, "inspect_budget");
    for (const id of ["!repair-cycle-a", "!repair-cycle-b"]) {
      assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [id])).rows[0].data.summary, "preserved body");
    }
  } finally {
    if (cfg) await query("UPDATE wiki_app_state SET value=$1::jsonb WHERE key='lintConfig'", [JSON.stringify(cfg.value)]);
    else await query("DELETE FROM wiki_app_state WHERE key='lintConfig'");
  }
}
module.exports = { verifyRemediationReconciliation };
