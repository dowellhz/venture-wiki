"use strict";

const assert = require("node:assert/strict");
const { createPostgresFinancingRadarNotificationStore } = require("../../storage/postgres/radar/postgres-financing-radar-notification-store.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");

async function verifyNotificationSelection({ query }) {
  const ids = Array.from({ length: 111 }, (_, index) => `notification-selection-${index}`);
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,updated_at)
    SELECT 'notification-selection-' || n, 'ingest-materials', 'completed',
      jsonb_build_object('channel','融资雷达','companyName','公司' || n),
      '2026-09-01'::timestamptz + n * interval '1 second'
    FROM generate_series(0,110) n`);
  await query(`INSERT INTO wiki_financing_radar_notify_claims (notify_key,job_id,status)
    SELECT 'job:notification-selection-' || n, 'notification-selection-' || n,
      (ARRAY['notifying','notified','uncertain','failed'])[1 + n % 4]
    FROM generate_series(0,109) n`);
  const store = createPostgresJobStore({ query });
  const pending = await store.readIngestJobSummaries({ ids, radarOnly: true, statuses: ["completed"],
    order: "oldest", limit: 5, excludeRadarNotificationClaims: true });
  assert.deepEqual(pending.map(job => job.id), [ids[110]], "durable-only claims must be filtered before LIMIT");
  const normal = await store.readIngestJobSummaries({ ids, radarOnly: true, statuses: ["completed"], order: "oldest", limit: 5 });
  assert.deepEqual(normal.map(job => job.id), ids.slice(0, 5), "inspection and reconciliation still see claimed jobs");
  assert.equal((await query("SELECT count(*)::int AS n FROM wiki_financing_radar_notify_claims WHERE job_id=ANY($1::text[])", [ids])).rows[0].n, 110);
  await query("UPDATE wiki_financing_radar_notify_claims SET updated_at=statement_timestamp()-interval '31 minutes' WHERE job_id=$1", [ids[0]]);
  const observer = createPostgresFinancingRadarNotificationStore({ query });
  const observation = await observer.readFinancingRadarNotificationStatus({ staleAfterMs: 1800000, limit: 5 });
  assert.equal(observation.available, true, observation.error);
  assert.equal(observation.hasMore, true);
  assert.equal(observation.counts.notifying, 27);
  assert.equal(observation.counts.notified, 28);
  assert.equal(observation.counts.uncertain, 55);
  assert.equal(observation.records[0].jobId, ids[0]);
  assert.equal(observation.records[0].deliveryStatus, "uncertain");
  assert.equal((await query("SELECT status FROM wiki_financing_radar_notify_claims WHERE job_id=$1", [ids[0]])).rows[0].status, "notifying");
  await verifyNotificationReconciliation({ query });
  await query("DELETE FROM wiki_financing_radar_notify_claims WHERE job_id=ANY($1::text[])", [ids]);
  await query("DELETE FROM wiki_jobs WHERE id=ANY($1::text[])", [ids]);
}

async function verifyNotificationReconciliation({ query }) {
  let claimSequence = 0;
  const store = createPostgresFinancingRadarNotificationStore({
    query,
    createClaimId: () => `verification-claim-${++claimSequence}`
  });
  const identity = { jobId: "notification-reconciliation", companyKey: "核对公司" };
  const first = await store.claimFinancingRadarNotification(identity);
  assert.equal(first.claimed, true);
  const uncertain = await store.completeFinancingRadarNotification({
    ...identity,
    claimId: first.claim.claimId,
    deliveryStatus: "uncertain",
    notified: false,
    notifyResult: { error: "response lost after external acceptance" }
  });
  assert.equal(uncertain.ok, true, uncertain.error);
  assert.equal(uncertain.claim.status, "uncertain");
  const reconciled = await store.reconcileFinancingRadarNotification({
    notifyKey: first.claim.notifyKey,
    expectedRevision: uncertain.claim.revision,
    decision: "confirmed-not-delivered",
    actor: "verification",
    reason: "verified against external channel"
  });
  assert.equal(reconciled.ok, true, reconciled.error);
  assert.equal(reconciled.claim.status, "retryable");
  const late = await store.completeFinancingRadarNotification({
    ...identity,
    claimId: first.claim.claimId,
    notifyResult: { sent: 1 }
  });
  assert.equal(late.code, "RADAR_NOTIFICATION_OWNERSHIP_LOST");
  const retry = await store.claimFinancingRadarNotification(identity);
  assert.equal(retry.claimed, true);
  assert.equal(retry.reason, "reclaimed");
  assert.notEqual(retry.claim.claimId, first.claim.claimId);
  const completed = await store.completeFinancingRadarNotification({
    ...identity,
    claimId: retry.claim.claimId,
    notifyResult: { sent: 1 }
  });
  assert.equal(completed.claim.status, "notified");
  assert.equal((await query("SELECT count(*)::int AS n FROM wiki_financing_radar_notify_claims WHERE job_id=$1", [identity.jobId])).rows[0].n, 1);
  await query("DELETE FROM wiki_financing_radar_notify_claims WHERE job_id=$1", [identity.jobId]);
}

module.exports = { verifyNotificationSelection };
