"use strict";

const assert = require("node:assert/strict");
const { createManualEvidenceSourceIntent } = require("../../radar-company/manual-evidence-source-intent.js");
const {
  createPostgresManualEvidenceSourceRetryStore
} = require("../../storage/postgres/radar/postgres-manual-evidence-source-retry-store.js");

async function verifyManualEvidenceSourceRetryRetention({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); }
    finally { client.release(); }
  };
  const store = createPostgresManualEvidenceSourceRetryStore({ withClient });
  const completed = sourceIntent("a", "retention-completed");
  const blocked = sourceIntent("b", "retention-blocked");
  const rollback = sourceIntent("c", "retention-rollback");
  await insertRetry(query, completed, { status: "completed", attempts: 4, manualGrants: 1,
    lastGrant: { actor: "fixture-admin", evidence: "reviewed", at: 10 }, largeHistory: "x".repeat(2000) });
  await insertRetry(query, blocked, { status: "blocked", attempts: 3, manualGrants: 0, lastError: "offline" });

  const retired = await store.runManualEvidenceSourceRetryRetention({ minimumAgeMs: 86400000, limit: 10 });
  assert.equal(retired.ok, true); assert.equal(retired.retired, 1); assert.equal(retired.invalid.length, 0);
  const compact = await readRetry(query, completed.id);
  assert.equal(compact.data.retired, true); assert.equal(compact.data.attempts, 4);
  assert.equal(compact.data.manualGrants, 1); assert.equal(compact.data.largeHistory, undefined);
  assert.equal((await store.claimManualEvidenceSourceRecovery(completed, "new-lease")).completed, true);
  const blockedRow = await readRetry(query, blocked.id);
  assert.equal(blockedRow.data.retired, undefined); assert.equal(blockedRow.data.status, "blocked");

  await insertRetry(query, rollback, { status: "completed", attempts: 1, manualGrants: 0, largeHistory: "y".repeat(2000) });
  await query(`UPDATE wiki_app_state SET value='{"version":1,"afterTaskId":""}'::jsonb
    WHERE key='manualEvidenceSourceRetryRetention:v1'`);
  const failingStore = createPostgresManualEvidenceSourceRetryStore({ withClient: async action => withClient(client => action({
    query: async (sql, params) => {
      if (/UPDATE wiki_app_state SET value/.test(sql)) return { rows: [] };
      return client.query(sql, params);
    }
  })) });
  await assert.rejects(failingStore.runManualEvidenceSourceRetryRetention({ minimumAgeMs: 86400000, limit: 10 }),
    /游标写入未确认/);
  const rolledBack = await readRetry(query, rollback.id);
  assert.equal(rolledBack.data.retired, undefined); assert.equal(rolledBack.data.largeHistory.length, 2000);
}

function sourceIntent(hex, candidateKey) {
  const digest = hex.repeat(64);
  return createManualEvidenceSourceIntent({ candidateKey, leaseId: "expired", version: 1 }, {
    version: 1, ref: `financing-radar-sources/${hex.repeat(24)}-${digest}.txt`, digest, byteSize: 4
  }).intent;
}

async function insertRetry(query, intent, state) {
  const taskId = `radar-source-retry-v1:${intent.id}`;
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision,updated_at)
    VALUES($1,'radar-source-retry-v1','radar_candidate',$2,$3,$4,1,now()-interval '40 days')`,
  [taskId, intent.identity.candidateKey, state.status, JSON.stringify({ version: 1, intentId: intent.id,
    phase: "reconcile", nextAttemptAt: 0, ...state })]);
}

async function readRetry(query, intentId) {
  return (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
    [`radar-source-retry-v1:${intentId}`])).rows[0];
}

module.exports = { verifyManualEvidenceSourceRetryRetention };
