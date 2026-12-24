"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  collectLegacyNotificationClaims,
  createPostgresFinancingRadarNotificationStore
} = require("../storage/postgres/radar/postgres-financing-radar-notification-store.js");

test("postgres financing radar notification claim is atomic by job and company", async () => {
  const database = createNotificationClaimDatabase();
  const store = createPostgresFinancingRadarNotificationStore({ query: database.query });

  const [first, duplicate] = await Promise.all([
    store.claimFinancingRadarNotification({ jobId: "job_1", companyKey: "示例科技" }),
    store.claimFinancingRadarNotification({ jobId: "job_1", companyKey: "示例科技" })
  ]);

  assert.equal([first, duplicate].filter((result) => result.claimed).length, 1);
  assert.equal([first, duplicate].find((result) => !result.claimed).reason, "in-progress");

  const sameCompany = await store.claimFinancingRadarNotification({
    jobId: "job_2",
    companyKey: "示例 科技"
  });
  assert.equal(sameCompany.claimed, false);
  assert.equal(sameCompany.reason, "in-progress");

  const completed = await store.completeFinancingRadarNotification({
    jobId: "job_1",
    companyKey: "示例科技",
    claimId: (first.claimed ? first : duplicate).claim.claimId,
    notifyResult: { sent: 2 }
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.claim.status, "notified");

  const afterCompletion = await store.claimFinancingRadarNotification({
    jobId: "job_1",
    companyKey: "示例科技"
  });
  assert.equal(afterCompletion.claimed, false);
  assert.equal(afterCompletion.alreadyNotified, true);
});

test("legacy notification claims seed the durable store before sending", async () => {
  const database = createNotificationClaimDatabase();
  const store = createPostgresFinancingRadarNotificationStore({ query: database.query });
  const radar = {
    feishuNotifiedJobIds: ["job_list"],
    feishuNotifiedCompanyKeys: ["历史 公司"],
    feishuNotifyClaims: [{
      jobId: "job_claim",
      companyKey: "Claim Co",
      status: "notified",
      sent: 2
    }],
    candidates: [{
      autoIngestJobId: "job_candidate",
      companyName: "候选公司",
      feishuNotifiedAt: "2026-07-18T00:00:00.000Z",
      feishuNotifyResult: { sent: 2 }
    }]
  };

  const collected = collectLegacyNotificationClaims(radar);
  const seeded = await store.seedFinancingRadarNotificationClaims(radar);

  assert.equal(seeded.ok, true);
  assert.equal(seeded.seeded, collected.length);
  assert.equal((await store.claimFinancingRadarNotification({ jobId: "job_list" })).alreadyNotified, true);
  assert.equal((await store.claimFinancingRadarNotification({ companyKey: "历史公司" })).alreadyNotified, true);
  assert.equal((await store.claimFinancingRadarNotification({ jobId: "job_candidate" })).alreadyNotified, true);
});

test("postgres schema enforces durable financing radar notification identities", () => {
  const schema = fs.readFileSync(path.join(__dirname, "..", "sql/postgres-wiki-core.sql"), "utf8");
  const ownershipMigration = fs.readFileSync(path.join(__dirname, "..", "sql/migrations/202609300001_financing_notification_delivery_ownership.sql"), "utf8");

  assert.match(schema, /CREATE TABLE IF NOT EXISTS wiki_financing_radar_notify_claims/);
  assert.match(schema, /CREATE UNIQUE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_job_idx/);
  assert.match(schema, /CREATE UNIQUE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_company_idx/);
  assert.match(ownershipMigration, /claim_id TEXT NOT NULL DEFAULT ''/);
  assert.match(ownershipMigration, /revision BIGINT NOT NULL DEFAULT 1/);
});

function createNotificationClaimDatabase() {
  const rows = [];
  let clock = 0;
  const now = () => `2026-07-18T00:${String(clock++).padStart(2, "0")}:00.000Z`;
  async function query(sql, params = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();
    if (normalized.startsWith("INSERT INTO wiki_financing_radar_notify_claims")) {
      const seed = !normalized.includes("status, claim_id, claimed_at");
      const [notifyKey, jobId, companyKey] = params;
      const conflict = rows.find((row) => (
        row.notify_key === notifyKey
        || (jobId && row.job_id === jobId)
        || (companyKey && row.company_key === companyKey)
      ));
      if (conflict) return { rowCount: 0, rows: [] };
      const row = {
        notify_key: notifyKey,
        job_id: jobId,
        company_key: companyKey,
        status: seed ? params[3] : "notifying",
        claim_id: seed ? "" : params[3],
        revision: 1,
        claimed_at: now(),
        updated_at: now(),
        notify_result: seed ? JSON.parse(params[4]) : {}
      };
      rows.push(row);
      return {
        rowCount: 1,
        rows: normalized.includes("RETURNING") ? [{ ...row }] : []
      };
    }
    if (normalized.includes("SET status = 'notifying'")) {
      const [notifyKey, jobId, companyKey, claimId] = params;
      const row = rows.find((item) => (
        item.notify_key === notifyKey || (jobId && item.job_id === jobId) || (companyKey && item.company_key === companyKey)
      ) && item.status === "retryable");
      if (!row) return { rowCount: 0, rows: [] };
      row.status = "notifying";
      row.claim_id = claimId;
      row.revision += 1;
      row.claimed_at = now();
      row.updated_at = now();
      return { rowCount: 1, rows: [{ ...row }] };
    }
    if (normalized.startsWith("SELECT notify_key")) {
      const [notifyKey, jobId, companyKey] = params;
      const row = rows.find((item) => (
        item.notify_key === notifyKey
        || (jobId && item.job_id === jobId)
        || (companyKey && item.company_key === companyKey)
      ));
      return { rowCount: row ? 1 : 0, rows: row ? [{ ...row }] : [] };
    }
    if (normalized.includes("UPDATE wiki_financing_radar_notify_claims")) {
      if (normalized.includes("claim_id = ''")) {
        const [notifyKey, expectedRevision, status, decision, actor, reason] = params;
        const row = rows.find((item) => item.notify_key === notifyKey
          && item.revision === expectedRevision
          && item.status !== "notified");
        if (!row) return { rowCount: 0, rows: [] };
        row.status = status;
        row.claim_id = "";
        row.revision += 1;
        row.updated_at = now();
        row.notify_result = { ...row.notify_result, reconciliation: { decision, actor, reason } };
        return { rowCount: 1, rows: [{ ...row }] };
      }
      const [notifyKey, jobId, status, notifyResult, companyKey] = params;
      const claimId = params[5];
      const matches = rows.filter((item) => (
        item.notify_key === notifyKey
        || (jobId && item.job_id === jobId)
        || (companyKey && item.company_key === companyKey)
      ) && item.status === "notifying" && item.claim_id === claimId);
      for (const row of matches) {
        row.status = status;
        row.revision += 1;
        row.notify_result = JSON.parse(notifyResult);
        row.updated_at = now();
      }
      return { rowCount: matches.length, rows: matches.slice(0, 1).map((row) => ({ ...row })) };
    }
    throw new Error(`Unexpected SQL: ${normalized}`);
  }
  return { query, rows };
}


test("uncertain durable delivery is neither retried nor promoted by legacy notified lists", async () => {
  const database = createNotificationClaimDatabase();
  const store = createPostgresFinancingRadarNotificationStore({ query: database.query });
  const claimed = await store.claimFinancingRadarNotification({ jobId: "job", companyKey: "公司" });
  const completed = await store.completeFinancingRadarNotification({ jobId: "job", companyKey: "公司",
    claimId: claimed.claim.claimId, deliveryStatus: "uncertain", notified: false, notifyResult: { sent: 1, failed: 1 } });
  assert.equal(completed.claim.status, "uncertain");
  const duplicate = await store.claimFinancingRadarNotification({ jobId: "other", companyKey: "公司" });
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.alreadyNotified, false);
  assert.equal(duplicate.reason, "delivery-uncertain");
  const migrated = collectLegacyNotificationClaims({ feishuNotifyClaims: [{ jobId: "job", status: "uncertain" }], feishuNotifiedJobIds: ["job"] });
  assert.equal(migrated.find(claim => claim.jobId === "job").status, "uncertain");
});

test("verified non-delivery grants a new fenced attempt and rejects the late old completion", async () => {
  const database = createNotificationClaimDatabase();
  let sequence = 0;
  const store = createPostgresFinancingRadarNotificationStore({
    query: database.query,
    createClaimId: () => `claim-${++sequence}`
  });
  const first = await store.claimFinancingRadarNotification({ jobId: "job", companyKey: "公司" });
  const uncertain = await store.completeFinancingRadarNotification({
    jobId: "job", companyKey: "公司", claimId: first.claim.claimId,
    deliveryStatus: "uncertain", notified: false, notifyResult: { error: "response lost" }
  });
  const reconciled = await store.reconcileFinancingRadarNotification({
    notifyKey: "job:job",
    expectedRevision: uncertain.claim.revision,
    decision: "confirmed-not-delivered",
    actor: "admin",
    reason: "飞书会话核对无消息"
  });
  assert.equal(reconciled.claim.status, "retryable");
  const oldCompletion = await store.completeFinancingRadarNotification({
    jobId: "job", companyKey: "公司", claimId: first.claim.claimId,
    notifyResult: { sent: 1 }
  });
  assert.equal(oldCompletion.ok, false);
  assert.equal(oldCompletion.code, "RADAR_NOTIFICATION_OWNERSHIP_LOST");

  const retry = await store.claimFinancingRadarNotification({ jobId: "job", companyKey: "公司" });
  assert.equal(retry.claimed, true);
  assert.equal(retry.reason, "reclaimed");
  assert.equal(retry.claim.claimId, "claim-2");
  assert.equal((await store.completeFinancingRadarNotification({
    jobId: "job", companyKey: "公司", claimId: retry.claim.claimId, notifyResult: { sent: 1 }
  })).claim.status, "notified");
});

test("verified delivery closes an uncertain record and conflicts on stale reconciliation", async () => {
  const database = createNotificationClaimDatabase();
  const store = createPostgresFinancingRadarNotificationStore({ query: database.query });
  const first = await store.claimFinancingRadarNotification({ jobId: "job", companyKey: "公司" });
  const uncertain = await store.completeFinancingRadarNotification({
    jobId: "job", companyKey: "公司", claimId: first.claim.claimId,
    deliveryStatus: "uncertain", notified: false, notifyResult: { error: "ack lost" }
  });
  const confirmed = await store.reconcileFinancingRadarNotification({
    notifyKey: "job:job", expectedRevision: uncertain.claim.revision,
    decision: "confirmed-delivered", actor: "admin"
  });
  assert.equal(confirmed.claim.status, "notified");
  assert.equal((await store.claimFinancingRadarNotification({ jobId: "job" })).alreadyNotified, true);
  const stale = await store.reconcileFinancingRadarNotification({
    notifyKey: "job:job", expectedRevision: uncertain.claim.revision,
    decision: "confirmed-not-delivered", actor: "admin"
  });
  assert.equal(stale.code, "RADAR_NOTIFICATION_RECONCILIATION_CONFLICT");
});


test("notification observation reports database-only uncertainty and truncated records without writes", async () => {
  const calls = [];
  const store = createPostgresFinancingRadarNotificationStore({ query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{ observed_at: "2026-09-29T00:00:00Z", counts: { notifying: 2, uncertain: 4, notified: 8 },
      records: [{ notify_key: "job:old", job_id: "old", status: "notifying", delivery_status: "uncertain",
        updated_at: "2026-09-28T00:00:00Z", notify_result: { error: "ack missing" } }] }] };
  } });
  const result = await store.readFinancingRadarNotificationStatus({ staleAfterMs: 1800000, limit: 1 });
  assert.equal(result.available, true);
  assert.equal(result.hasMore, true);
  assert.equal(result.records[0].status, "notifying");
  assert.equal(result.records[0].deliveryStatus, "uncertain");
  assert.deepEqual(calls[0].params, [1800000, 1]);
  assert.match(calls[0].sql, /statement_timestamp\(\)/);
  assert.doesNotMatch(calls[0].sql, /\b(?:UPDATE|DELETE|INSERT)\b/);
});

test("unavailable notification observation does not report a zero backlog", async () => {
  const store = createPostgresFinancingRadarNotificationStore({ query: async () => { throw new Error("database unavailable"); } });
  const result = await store.readFinancingRadarNotificationStatus({ staleAfterMs: 1800000 });
  assert.equal(result.available, false);
  assert.equal(result.counts, undefined);
  assert.match(result.error, /unavailable/);
});
