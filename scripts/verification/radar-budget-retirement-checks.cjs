"use strict";
const assert = require("node:assert/strict");
const { writeStdout } = require("../../shared/cli-output.js");
const { stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");
const { createPostgresRadarBudgetObservationStore } = require("../../storage/postgres/radar/postgres-radar-budget-observation-store.js");
const { createPostgresRadarBudgetRetentionStore } = require("../../storage/postgres/radar/postgres-radar-budget-retention-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createFinancingModelBudgetSessionService } = require("../../radar-company/financing-model-budget-session-service.js");

async function verifyBudgetRetirement({ query, withClient, seed }) {
  const store = createPostgresRadarBudgetRetentionStore({ withClient, stableHash });
  const startedAt = Date.now() - 40 * 86400000;
  const original = { version: 1, taskId: "retirement-business", startedAt,
    limits: { maxCalls: 10, maxTokens: 1000, maxDurationMs: 1000 }, calls: [{
      id: "spent", attemptId: "old-job", operation: "research", model: "test", requestRevision: "old-input",
      reservedTokens: 100, actualTokens: 70, status: "succeeded", startedAt: startedAt + 1
    }] };
  async function insert(taskId, ownerId, overrides = {}) {
    const checkpoint = { ...original, taskId, ...overrides };
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints
      (task_id, namespace, owner_type, owner_id, status, data, revision, updated_at)
      VALUES ($1, 'radar-model-budget-v1', 'radar_candidate', $2, 'running', $3::jsonb, 1, clock_timestamp()-interval '40 days')`,
    [`radar-model-budget-v1:${taskId}`, ownerId, JSON.stringify(checkpoint)]);
  }
  await insert(original.taskId, "retirement-owner");
  await seed("retirement-existing-owner");
  await insert("retirement-existing", "retirement-existing-owner");
  await insert("retirement-uncertain", "retirement-uncertain-owner", {
    calls: [{ ...original.calls[0], status: "uncertain", actualTokens: null }]
  });
  await insert("retirement-pending", "retirement-pending-owner");
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id, namespace, owner_type, owner_id, status, data) VALUES
    ('retirement-pending-recovery', 'radar-job-recovery-v1', 'radar_candidate', 'retirement-pending-owner', 'waiting', '{}'::jsonb)`);
  const observe = async () => withClient(async client => {
    await client.query("BEGIN READ ONLY");
    try {
      const observer = createPostgresRadarBudgetObservationStore({ query: client.query.bind(client) });
      const records = [];
      let afterTaskId = "";
      do {
        const page = await observer.readRadarModelBudgetObservations({ afterTaskId, limit: 2 });
        assert.equal(page.ok, true);
        assert.ok(page.records.length <= 2);
        records.push(...page.records);
        afterTaskId = page.nextTaskId;
      } while (afterTaskId);
      assert.equal(new Set(records.map(row => row.ledgerId)).size, records.length);
      return records;
    } finally { await client.query("ROLLBACK"); }
  });
  const beforeObservation = await observe();
  const results = await Promise.all([store.retireRadarModelBudgets(), store.retireRadarModelBudgets()]);
  assert.equal(results.reduce((sum, result) => sum + result.retired, 0), 2);
  const read = async taskId => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${taskId}`])).rows[0].data;
  const retired = await read(original.taskId);
  assert.equal(retired.kind, "retired-model-budget");
  assert.equal(retired.chargedCalls, 1);
  assert.equal(retired.chargedTokens, 70);
  assert.equal(retired.sourceFingerprint, stableHash(original));
  const afterObservation = await observe();
  const business = rows => rows.find(row => row.taskId === original.taskId);
  assert.deepEqual(business(beforeObservation).usage, business(afterObservation).usage);
  assert.equal(business(afterObservation).retired, true);
  const uncertain = afterObservation.find(row => row.taskId === "retirement-uncertain");
  assert.equal(uncertain.retired, true);
  assert.equal(uncertain.usage.uncertainCalls, 1);
  assert.equal(uncertain.usage.recordedActualTokens, 0);
  assert.equal(uncertain.usage.conservativeTokens, 100);
  writeStdout("PASS readonly budget pagination preserves usage across retirement and distinguishes uncertain reservations");

  for (const taskId of ["retirement-existing", "retirement-pending"]) assert.equal((await read(taskId)).version, 1);
  assert.equal((await store.retireRadarModelBudgets()).retired, 0);

  await seed("retirement-owner");
  await query(`UPDATE wiki_jobs SET status='running', lease_id='new-lease', lease_expires_at=clock_timestamp()+interval '5 minutes'
    WHERE id='retirement-owner'`);
  await query(`UPDATE wiki_financing_radar_candidates SET data=data || '{"autoIngestTaskId":"retirement-business"}'::jsonb
    WHERE candidate_key='retirement-owner'`);
  const budgets = createPostgresRadarModelBudgetStore({ withClient });
  const identity = { taskId: original.taskId, candidateKey: "retirement-owner", jobId: "retirement-owner", leaseId: "new-lease" };
  const loaded = await budgets.readRadarModelBudget(identity);
  assert.equal(loaded.checkpoint.kind, "retired-model-budget");
  assert.equal((await budgets.writeRadarModelBudget(identity, original, { expectedRevision: loaded.revision })).code, "RADAR_MODEL_BUDGET_RETIRED");
  const sessions = createFinancingModelBudgetSessionService({ store: budgets,
    createBudgetService: () => assert.fail("retired task must not create a new budget"),
    initializeCheckpoint: () => assert.fail("retired task must not get another recovery grant") });
  assert.equal((await sessions.open({ identity, initialCheckpoint: original })).code, "RADAR_MODEL_BUDGET_RETIRED");
  await insert("000-auto-invalid", "auto-invalid-owner", { limits: {} });
  await insert("001-auto-expired", "auto-expired-owner-1");
  await insert("002-auto-expired", "auto-expired-owner-2");
  await insert("003-auto-live", "auto-live-owner", {
    limits: { ...original.limits, maxDurationMs: 60 * 86400000 }
  });
  const cursorKey = "radarModelBudgetRetention:v1";
  await query("DELETE FROM wiki_app_state WHERE key=$1", [cursorKey]);
  const preview = await store.readRadarModelBudgetRetentionPreview({ limit: 2 });
  assert.equal(preview.retired, 0);
  assert.equal(preview.eligible, 1);
  assert.equal(preview.invalid.length, 1);
  assert.ok(preview.scannedBytes > 0);
  assert.equal((await query("SELECT 1 FROM wiki_app_state WHERE key=$1", [cursorKey])).rows.length, 0);
  const first = await store.runRadarModelBudgetRetention({ limit: 1 });
  assert.equal(first.invalid.length, 1);
  const cursorBefore = (await query("SELECT value FROM wiki_app_state WHERE key=$1", [cursorKey])).rows[0].value;
  assert.equal(cursorBefore.afterTaskId, "radar-model-budget-v1:000-auto-invalid");
  const failCursor = createPostgresRadarBudgetRetentionStore({ stableHash, withClient: action => withClient(client => action({
    query: (sql, params) => {
      if (sql.startsWith("UPDATE wiki_app_state")) throw new Error("injected cursor save failure");
      return client.query(sql, params);
    }
  })) });
  await assert.rejects(failCursor.runRadarModelBudgetRetention({ limit: 1 }), /cursor save failure/);
  assert.equal((await read("001-auto-expired")).version, 1);
  assert.deepEqual((await query("SELECT value FROM wiki_app_state WHERE key=$1", [cursorKey])).rows[0].value, cursorBefore);
  const resumed = createPostgresRadarBudgetRetentionStore({ withClient, stableHash });
  const automatic = await Promise.all([resumed.runRadarModelBudgetRetention({ limit: 1 }), store.runRadarModelBudgetRetention({ limit: 1 })]);
  assert.equal(automatic.reduce((sum, result) => sum + result.retired, 0), 2);
  assert.equal(new Set(automatic.map(result => result.nextTaskId)).size, 2);
  assert.ok(automatic.every(result => result.retiredBytesBefore > 0 && result.retiredBytesAfter > 0));
  const view = await resumed.readRadarModelBudgetRetentionPreview({ limit: 1 });
  assert.equal(view.lastBatch.retired, 1);
  assert.equal(view.afterTaskId, "radar-model-budget-v1:002-auto-expired");
  assert.equal((await resumed.runRadarModelBudgetRetention()).retained, 1);
  const end = await resumed.runRadarModelBudgetRetention();
  assert.equal(end.scanned, 0);
  assert.equal(end.nextTaskId, "");
  assert.equal((await resumed.readRadarModelBudgetRetentionPreview({ limit: 1 })).invalid.length, 1);
  writeStdout("PASS budget retirement retains charged totals and unknown/live recovery ledgers; concurrent retirement is idempotent and recreated owners cannot regrant or overwrite allowance");
  writeStdout("PASS budget retention preview is read-only, invalid records do not starve later batches, and durable cursor commits atomically with retired ledgers across restarted and concurrent workers");
}

module.exports = { verifyBudgetRetirement };
