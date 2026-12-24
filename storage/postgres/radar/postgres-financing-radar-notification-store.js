"use strict";

const { Result } = require("../../../shared/result.js");
const { normalizeCompactCompanyName } = require("../../../shared/company-name-normalizer.js");
const { randomUUID } = require("node:crypto");

function createPostgresFinancingRadarNotificationStore({ query, createClaimId = randomUUID } = {}) {
  async function readFinancingRadarNotificationStatus({ limit = 20, staleAfterMs } = {}) {
    if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs <= 0) return Result.fail("通知在途观察时限无效", { available: false });
    const boundedLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));
    try {
      const result = await query(`WITH observed AS MATERIALIZED (
        SELECT *, CASE
          WHEN status='notifying' AND updated_at >= statement_timestamp() - $1::double precision * interval '1 millisecond' THEN 'notifying'
          WHEN status='notified' THEN 'notified'
          WHEN status='retryable' THEN 'retryable'
          ELSE 'uncertain' END AS delivery_status
        FROM wiki_financing_radar_notify_claims
      ) SELECT statement_timestamp() AS observed_at,
        (SELECT jsonb_object_agg(delivery_status, n) FROM (
          SELECT delivery_status, count(*)::int AS n FROM observed GROUP BY delivery_status
        ) counts) AS counts,
        (SELECT jsonb_agg(record ORDER BY record.updated_at, record.notify_key) FROM (
          SELECT notify_key, job_id, company_key, status, delivery_status, claim_id, revision,
                 claimed_at, updated_at, notify_result
          FROM observed WHERE delivery_status <> 'notified' ORDER BY updated_at, notify_key LIMIT $2
        ) record) AS records`, [staleAfterMs, boundedLimit]);
      const row = result.rows[0];
      if (!row) return Result.fail("通知诊断未返回观察结果", { available: false });
      const records = (row.records || []).map(record => ({ ...rowToClaim(record), deliveryStatus: record.delivery_status }));
      const counts = row.counts || {};
      return Result.ok({ available: true, observedAt: row.observed_at, staleAfterMs, counts, records,
        hasMore: Number(counts.notifying || 0) + Number(counts.uncertain || 0)
          + Number(counts.retryable || 0) > records.length });
    } catch (error) { return Result.fail(error, { available: false }); }
  }

  async function claimFinancingRadarNotification(input = {}) {
    const identity = normalizeIdentity(input);
    if (!identity.notifyKey) return Result.fail("financing radar notification identity required");
    const claimId = String(createClaimId() || "").trim();
    if (!claimId) return Result.fail("financing radar notification claim id required");
    try {
      const inserted = await query(`
        INSERT INTO wiki_financing_radar_notify_claims (
          notify_key, job_id, company_key, status, claim_id, claimed_at, updated_at, notify_result
        )
        VALUES ($1, $2, $3, 'notifying', $4, now(), now(), '{}'::jsonb)
        ON CONFLICT DO NOTHING
        RETURNING notify_key, job_id, company_key, status, claim_id, revision, claimed_at, updated_at
      `, [identity.notifyKey, identity.jobId, identity.companyKey, claimId]);
      if (inserted?.rowCount > 0) {
        return Result.ok({
          claimed: true,
          alreadyNotified: false,
          reason: "claimed",
          claim: rowToClaim(inserted.rows[0])
        });
      }
      const reclaimed = await query(`
        WITH target AS MATERIALIZED (
          SELECT notify_key
          FROM wiki_financing_radar_notify_claims
          WHERE (notify_key = $1
             OR ($2 <> '' AND job_id = $2)
             OR ($3 <> '' AND company_key = $3))
            AND status = 'retryable'
          ORDER BY CASE WHEN notify_key = $1 THEN 0 ELSE 1 END, updated_at DESC, notify_key
          LIMIT 1
          FOR UPDATE
        )
        UPDATE wiki_financing_radar_notify_claims
        SET status = 'notifying',
            claim_id = $4,
            revision = revision + 1,
            claimed_at = now(),
            updated_at = now(),
            notify_result = notify_result || jsonb_build_object(
              'retryStartedAt', now()::text,
              'previousReconciliation', notify_result->'reconciliation'
            )
        FROM target
        WHERE wiki_financing_radar_notify_claims.notify_key = target.notify_key
          AND wiki_financing_radar_notify_claims.status = 'retryable'
        RETURNING wiki_financing_radar_notify_claims.notify_key,
          wiki_financing_radar_notify_claims.job_id,
          wiki_financing_radar_notify_claims.company_key,
          wiki_financing_radar_notify_claims.status,
          wiki_financing_radar_notify_claims.claim_id,
          wiki_financing_radar_notify_claims.revision,
          wiki_financing_radar_notify_claims.claimed_at,
          wiki_financing_radar_notify_claims.updated_at,
          wiki_financing_radar_notify_claims.notify_result
      `, [identity.notifyKey, identity.jobId, identity.companyKey, claimId]);
      if (reclaimed?.rowCount > 0) {
        return Result.ok({ claimed: true, alreadyNotified: false, reason: "reclaimed", claim: rowToClaim(reclaimed.rows[0]) });
      }
      const existing = await findNotificationClaim(identity);
      if (!existing) return Result.fail("financing radar notification claim conflict could not be resolved");
      return Result.ok({
        claimed: false,
        alreadyNotified: existing.status === "notified",
        reason: existing.status === "notified" ? "already-notified" : existing.status === "notifying" ? "in-progress" : "delivery-uncertain",
        claim: existing
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function completeFinancingRadarNotification(input = {}) {
    const identity = normalizeIdentity(input);
    if (!identity.notifyKey) return Result.fail("financing radar notification identity required");
    const claimId = String(input.claimId || "").trim();
    if (!claimId) return Result.fail("financing radar notification claim id required");
    const status = input.deliveryStatus === "uncertain" ? "uncertain" : input.notified === false ? "failed" : "notified";
    try {
      const result = await query(`
        WITH target AS MATERIALIZED (
          SELECT notify_key
          FROM wiki_financing_radar_notify_claims
          WHERE (notify_key = $1
             OR ($2 <> '' AND job_id = $2)
             OR ($5 <> '' AND company_key = $5))
            AND status = 'notifying'
            AND claim_id = $6
          ORDER BY CASE WHEN notify_key = $1 THEN 0 ELSE 1 END, updated_at DESC, notify_key
          LIMIT 1
          FOR UPDATE
        )
        UPDATE wiki_financing_radar_notify_claims
        SET status = $3,
            revision = revision + 1,
            updated_at = now(),
            notify_result = $4::jsonb
        FROM target
        WHERE wiki_financing_radar_notify_claims.notify_key = target.notify_key
          AND wiki_financing_radar_notify_claims.status = 'notifying'
          AND wiki_financing_radar_notify_claims.claim_id = $6
        RETURNING wiki_financing_radar_notify_claims.notify_key,
          wiki_financing_radar_notify_claims.job_id,
          wiki_financing_radar_notify_claims.company_key,
          wiki_financing_radar_notify_claims.status,
          wiki_financing_radar_notify_claims.claim_id,
          wiki_financing_radar_notify_claims.revision,
          wiki_financing_radar_notify_claims.claimed_at,
          wiki_financing_radar_notify_claims.updated_at,
          wiki_financing_radar_notify_claims.notify_result
      `, [
        identity.notifyKey,
        identity.jobId,
        status,
        JSON.stringify(input.notifyResult || {}),
        identity.companyKey,
        claimId
      ]);
      if (!result?.rowCount) return Result.fail("financing radar notification ownership lost", {
        code: "RADAR_NOTIFICATION_OWNERSHIP_LOST", retryable: false
      });
      return Result.ok({ claim: rowToClaim(result.rows[0]) });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function reconcileFinancingRadarNotification(input = {}) {
    const notifyKey = String(input.notifyKey || "").trim();
    const expectedRevision = Number(input.expectedRevision);
    const decision = String(input.decision || "").trim();
    const actor = String(input.actor || "").trim();
    const reason = String(input.reason || "").trim();
    if (!notifyKey || !Number.isSafeInteger(expectedRevision) || expectedRevision <= 0) return Result.fail("通知核对需要记录键和当前版本", {
      code: "RADAR_NOTIFICATION_RECONCILIATION_INPUT_INVALID", retryable: false
    });
    if (!actor) return Result.fail("通知核对需要操作人", {
      code: "RADAR_NOTIFICATION_RECONCILIATION_ACTOR_REQUIRED", retryable: false
    });
    const status = decision === "confirmed-delivered" ? "notified"
      : decision === "confirmed-not-delivered" ? "retryable" : "";
    if (!status) return Result.fail("通知核对决定无效", {
      code: "RADAR_NOTIFICATION_RECONCILIATION_DECISION_INVALID", retryable: false
    });
    try {
      const result = await query(`
        UPDATE wiki_financing_radar_notify_claims
        SET status = $3,
            claim_id = '',
            revision = revision + 1,
            updated_at = now(),
            notify_result = notify_result || jsonb_build_object('reconciliation', jsonb_build_object(
              'decision', $4::text,
              'actor', $5::text,
              'reason', $6::text,
              'at', now()::text
            ))
        WHERE notify_key = $1
          AND revision = $2::bigint
          AND status <> 'notified'
        RETURNING notify_key, job_id, company_key, status, claim_id, revision, claimed_at, updated_at, notify_result
      `, [notifyKey, expectedRevision, status, decision, actor, reason]);
      if (!result?.rowCount) return Result.fail("通知记录已变化，请刷新后重新核对", {
        code: "RADAR_NOTIFICATION_RECONCILIATION_CONFLICT", retryable: true
      });
      return Result.ok({ decision, claim: rowToClaim(result.rows[0]) });
    } catch (error) { return Result.fail(error); }
  }

  async function seedFinancingRadarNotificationClaims(financingRadar = {}) {
    const claims = collectLegacyNotificationClaims(financingRadar);
    let seeded = 0;
    try {
      for (const claim of claims) {
        const result = await query(`
          INSERT INTO wiki_financing_radar_notify_claims (
            notify_key, job_id, company_key, status, claimed_at, updated_at, notify_result
          )
          VALUES ($1, $2, $3, $4, now(), now(), $5::jsonb)
          ON CONFLICT DO NOTHING
        `, [
          claim.notifyKey,
          claim.jobId,
          claim.companyKey,
          claim.status,
          JSON.stringify(claim.notifyResult || {})
        ]);
        seeded += Number(result?.rowCount || 0);
      }
      return Result.ok({ seeded, scanned: claims.length });
    } catch (error) {
      return Result.fail(error, { seeded, scanned: claims.length });
    }
  }

  async function findNotificationClaim(identity) {
    const result = await query(`
      SELECT notify_key, job_id, company_key, status, claim_id, revision, claimed_at, updated_at, notify_result
      FROM wiki_financing_radar_notify_claims
      WHERE notify_key = $1
         OR ($2 <> '' AND job_id = $2)
         OR ($3 <> '' AND company_key = $3)
      ORDER BY CASE status WHEN 'notified' THEN 0 WHEN 'notifying' THEN 1 ELSE 2 END,
               updated_at DESC
      LIMIT 1
    `, [identity.notifyKey, identity.jobId, identity.companyKey]);
    return result?.rows?.[0] ? rowToClaim(result.rows[0]) : null;
  }

  return {
    readFinancingRadarNotificationStatus,
    claimFinancingRadarNotification,
    completeFinancingRadarNotification,
    reconcileFinancingRadarNotification,
    seedFinancingRadarNotificationClaims
  };
}

function collectLegacyNotificationClaims(financingRadar = {}) {
  const radar = financingRadar && typeof financingRadar === "object" ? financingRadar : {};
  const claims = new Map();
  for (const claim of Array.isArray(radar.feishuNotifyClaims) ? radar.feishuNotifyClaims : []) {
    addClaim(claims, {
      jobId: claim?.jobId,
      companyKey: claim?.companyKey,
      status: claim?.status,
      notifyResult: claim
    });
  }
  for (const candidate of Array.isArray(radar.candidates) ? radar.candidates : []) {
    if (!candidate?.feishuNotifiedAt) continue;
    addClaim(claims, {
      jobId: candidate.autoIngestJobId,
      companyKey: candidate.companyName,
      status: "notified",
      notifyResult: candidate.feishuNotifyResult
    });
  }
  for (const jobId of Array.isArray(radar.feishuNotifiedJobIds) ? radar.feishuNotifiedJobIds : []) {
    addClaim(claims, { jobId, status: "notified" });
  }
  for (const companyKey of Array.isArray(radar.feishuNotifiedCompanyKeys) ? radar.feishuNotifiedCompanyKeys : []) {
    addClaim(claims, { companyKey, status: "notified" });
  }
  return Array.from(claims.values());
}

function addClaim(claims, value = {}) {
  const identity = normalizeIdentity(value);
  if (!identity.notifyKey) return;
  const existing = claims.get(identity.notifyKey);
  const next = {
    ...identity,
    status: ["notified", "notifying", "uncertain", "failed"].includes(value.status) ? value.status : "uncertain",
    notifyResult: value.notifyResult || {}
  };
  if (!existing) claims.set(identity.notifyKey, next);
}

function normalizeIdentity(input = {}) {
  const jobId = String(input.jobId || "").trim();
  const companyKey = normalizeCompactCompanyName(input.companyKey || input.companyName);
  return {
    notifyKey: jobId ? `job:${jobId}` : (companyKey ? `company:${companyKey}` : ""),
    jobId,
    companyKey
  };
}

function rowToClaim(row = {}) {
  return {
    notifyKey: String(row.notify_key || ""),
    jobId: String(row.job_id || ""),
    companyKey: String(row.company_key || ""),
    status: String(row.status || ""),
    claimId: String(row.claim_id || ""),
    revision: Number(row.revision || 0),
    claimedAt: dateText(row.claimed_at),
    updatedAt: dateText(row.updated_at),
    notifyResult: row.notify_result && typeof row.notify_result === "object" ? row.notify_result : {}
  };
}

function dateText(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

module.exports = {
  collectLegacyNotificationClaims,
  createPostgresFinancingRadarNotificationStore
};
