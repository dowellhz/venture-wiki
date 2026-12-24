"use strict";

function createPostgresFinancingReportScheduleManifestStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("financing report schedule manifest query required");

  async function readRuns(scheduleKeys = []) {
    const keys = normalizeKeys(scheduleKeys);
    if (!keys.length) return [];
    const result = await query(`
      SELECT *
      FROM wiki_financing_report_schedule_manifests
      WHERE schedule_key = ANY($1::text[])
      ORDER BY schedule_key ASC
    `, [keys]);
    return (result?.rows || []).map(mapRow);
  }

  async function claimRun({ job, workerId, leaseToken, leaseMs, now } = {}) {
    const value = normalizeClaim({ job, workerId, leaseToken, leaseMs, now });
    const result = await query(`
      INSERT INTO wiki_financing_report_schedule_manifests (
        schedule_key, report_kind, variant, title, from_date, to_date,
        status, attempt_count, worker_id, lease_token, lease_expires_at,
        checkpoint, last_error, started_at, finished_at, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::date, $6::date,
        'running', 1, $7, $8, $9::timestamptz + ($10 * interval '1 millisecond'),
        '{}'::jsonb, '', $9::timestamptz, NULL, $9::timestamptz, $9::timestamptz
      )
      ON CONFLICT (schedule_key) DO UPDATE SET
        report_kind = EXCLUDED.report_kind,
        variant = EXCLUDED.variant,
        title = EXCLUDED.title,
        from_date = EXCLUDED.from_date,
        to_date = EXCLUDED.to_date,
        status = 'running',
        attempt_count = wiki_financing_report_schedule_manifests.attempt_count + 1,
        worker_id = EXCLUDED.worker_id,
        lease_token = EXCLUDED.lease_token,
        lease_expires_at = EXCLUDED.lease_expires_at,
        last_error = '',
        started_at = EXCLUDED.started_at,
        finished_at = NULL,
        updated_at = EXCLUDED.updated_at
      WHERE wiki_financing_report_schedule_manifests.status <> 'completed'
        AND (
          wiki_financing_report_schedule_manifests.status <> 'running'
          OR wiki_financing_report_schedule_manifests.lease_expires_at <= $9::timestamptz
        )
      RETURNING *
    `, [
      value.job.key,
      value.job.kind,
      value.job.variant,
      value.job.title,
      value.job.from,
      value.job.to,
      value.workerId,
      value.leaseToken,
      value.now,
      value.leaseMs
    ]);
    if (result?.rows?.[0]) return { claimed: true, run: mapRow(result.rows[0]) };
    const existing = await readRuns([value.job.key]);
    return { claimed: false, run: existing[0] || null };
  }

  async function renewRun({ scheduleKey, workerId, leaseToken, leaseMs, now } = {}) {
    const value = normalizeLeaseArgs({ scheduleKey, workerId, leaseToken, leaseMs, now });
    const result = await query(`
      UPDATE wiki_financing_report_schedule_manifests
      SET lease_expires_at = $4::timestamptz + ($5 * interval '1 millisecond'),
          updated_at = $4::timestamptz
      WHERE schedule_key = $1
        AND status = 'running'
        AND worker_id = $2
        AND lease_token = $3
        AND lease_expires_at > $4::timestamptz
      RETURNING *
    `, [value.scheduleKey, value.workerId, value.leaseToken, value.now, value.leaseMs]);
    return { renewed: Boolean(result?.rows?.length), run: mapRow(result?.rows?.[0]) };
  }

  async function completeRun(args = {}) {
    return transitionRun({ ...args, status: "completed", error: "" });
  }

  async function failRun(args = {}) {
    return transitionRun({ ...args, status: "failed" });
  }

  async function transitionRun({ scheduleKey, workerId, leaseToken, status, checkpoint = {}, error = "", now } = {}) {
    const value = normalizeLeaseArgs({ scheduleKey, workerId, leaseToken, leaseMs: 1_000, now });
    const result = await query(`
      UPDATE wiki_financing_report_schedule_manifests
      SET status = $4,
          checkpoint = $5::jsonb,
          last_error = $6,
          worker_id = '',
          lease_token = '',
          lease_expires_at = NULL,
          finished_at = $7::timestamptz,
          updated_at = $7::timestamptz
      WHERE schedule_key = $1
        AND status = 'running'
        AND worker_id = $2
        AND lease_token = $3
        AND lease_expires_at > $7::timestamptz
      RETURNING *
    `, [
      value.scheduleKey,
      value.workerId,
      value.leaseToken,
      status,
      JSON.stringify(normalizeCheckpoint(checkpoint)),
      String(error?.message || error || "").slice(0, 2_000),
      value.now
    ]);
    return { applied: Boolean(result?.rows?.length), run: mapRow(result?.rows?.[0]) };
  }

  return Object.freeze({ claimRun, completeRun, failRun, readRuns, renewRun });
}

function normalizeClaim({ job = {}, workerId, leaseToken, leaseMs, now }) {
  const kind = requiredString(job.kind, "job.kind");
  if (!["weekly", "monthly", "semiannual"].includes(kind)) throw new TypeError("unsupported report kind");
  return {
    job: {
      key: requiredString(job.key, "job.key"),
      kind,
      variant: String(job.variant || "").trim(),
      title: String(job.title || "").trim(),
      from: requiredDate(job.from, "job.from"),
      to: requiredDate(job.to, "job.to")
    },
    workerId: requiredString(workerId, "workerId"),
    leaseToken: requiredString(leaseToken, "leaseToken"),
    leaseMs: boundedLease(leaseMs),
    now: requiredTimestamp(now, "now")
  };
}

function normalizeLeaseArgs({ scheduleKey, workerId, leaseToken, leaseMs, now }) {
  return {
    scheduleKey: requiredString(scheduleKey, "scheduleKey"),
    workerId: requiredString(workerId, "workerId"),
    leaseToken: requiredString(leaseToken, "leaseToken"),
    leaseMs: boundedLease(leaseMs),
    now: requiredTimestamp(now, "now")
  };
}

function mapRow(row) {
  if (!row) return null;
  return {
    scheduleKey: row.schedule_key,
    kind: row.report_kind,
    variant: row.variant || "",
    title: row.title || "",
    from: toDate(row.from_date),
    to: toDate(row.to_date),
    status: row.status,
    attemptCount: Number(row.attempt_count || 0),
    workerId: row.worker_id || "",
    leaseToken: row.lease_token || "",
    leaseExpiresAt: toIso(row.lease_expires_at),
    checkpoint: normalizeCheckpoint(row.checkpoint),
    lastError: row.last_error || "",
    startedAt: toIso(row.started_at),
    finishedAt: toIso(row.finished_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function normalizeKeys(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

function normalizeCheckpoint(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

function boundedLease(value) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1_000 || normalized > 86_400_000) {
    throw new TypeError("leaseMs must be between 1000 and 86400000");
  }
  return normalized;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new TypeError(`${label} required`);
  return normalized;
}

function requiredDate(value, label) {
  const normalized = requiredString(value, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) throw new TypeError(`${label} must be YYYY-MM-DD`);
  return normalized;
}

function requiredTimestamp(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${label} must be a timestamp`);
  return date.toISOString();
}

function toIso(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function toDate(value) {
  return toIso(value).slice(0, 10);
}

module.exports = { createPostgresFinancingReportScheduleManifestStore };
