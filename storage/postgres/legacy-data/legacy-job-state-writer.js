"use strict";

const { stableHash, dateOrNull } = require("../postgres-wiki-utils.js");

async function upsertJobWithClient(client, job = {}) {
  if (!job?.id) return { inserted: false, conflict: false };
  const result = await client.query(`
    INSERT INTO wiki_jobs (
      id, job_type, status, payload, checkpoint, progress, progress_events,
      result, error, started_at, updated_at, heartbeat_at, completed_at,
      shutdown_at, shutdown_reason, data, version, lease_id, lease_expires_at, outcome
    )
    VALUES (
      $1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb,
      $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16::jsonb,
      $17, $18, $19, $20
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING id
  `, [
    String(job.id),
    job.type || "",
    job.status || "",
    JSON.stringify(job.payload || {}),
    JSON.stringify(job.checkpoint || null),
    JSON.stringify(job.progress || null),
    JSON.stringify(Array.isArray(job.progressEvents) ? job.progressEvents : []),
    JSON.stringify(job.result || null),
    job.error || "",
    dateOrNull(job.startedAt || job.createdAt),
    dateOrNull(job.updatedAt) || new Date(),
    dateOrNull(job.heartbeatAt),
    dateOrNull(job.completedAt),
    dateOrNull(job.shutdownAt),
    job.shutdownReason || "",
    JSON.stringify(job || {}),
    Number.isSafeInteger(Number(job.version)) && Number(job.version) >= 0 ? Number(job.version) : 0,
    String(job.leaseId || ""),
    dateOrNull(job.leaseExpiresAt),
    String(job.outcome || "")
  ]);
  const inserted = Boolean(result?.rows?.length);
  return { inserted, conflict: !inserted };
}

async function writeAppStateValueWithClient(client, key, value) {
  const safeKey = String(key || "").trim();
  if (!safeKey) return;
  await client.query(`
    INSERT INTO wiki_app_state (key, value, content_hash, updated_at)
    VALUES ($1, $2::jsonb, $3, now())
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      content_hash = EXCLUDED.content_hash,
      updated_at = now()
  `, [safeKey, JSON.stringify(value), stableHash(value)]);
}

module.exports = {
  upsertJobWithClient,
  writeAppStateValueWithClient
};
