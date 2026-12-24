"use strict";

async function finalizeJobWithClient(client, job = {}, { dateOrNull = defaultDateOrNull } = {}) {
  const completedAt = dateOrNull(job.completedAt) || new Date();
  const updatedAt = dateOrNull(job.updatedAt) || completedAt;
  const heartbeatAt = dateOrNull(job.heartbeatAt) || updatedAt;
  return client.query(`
    WITH finalization_owner AS MATERIALIZED (
      SELECT id, job_type, status, lease_id, lease_expires_at FROM wiki_jobs WHERE id = $1 FOR UPDATE
    )
    UPDATE wiki_jobs
    SET status = $2,
        version = version + 1,
        result = $3::jsonb,
        error = $4,
        completed_at = $5,
        updated_at = $6,
        heartbeat_at = $7,
        progress = $8::jsonb,
        progress_events = $9::jsonb,
        outcome = $10,
        lease_id = '',
        lease_expires_at = NULL,
        shutdown_at = NULL,
        shutdown_reason = '',
        data = COALESCE(data, '{}'::jsonb) || jsonb_build_object(
          'status', $2::text,
          'version', version + 1,
          'result', $3::jsonb,
          'error', $4::text,
          'completedAt', to_jsonb($5::timestamptz::text),
          'updatedAt', to_jsonb($6::timestamptz::text),
          'heartbeatAt', to_jsonb($7::timestamptz::text),
          'progress', $8::jsonb,
          'progressEvents', $9::jsonb,
          'outcome', $10::text,
          'leaseId', '',
          'leaseExpiresAt', '',
          'shutdownAt', '',
          'shutdownReason', ''
        ) || CASE WHEN lease_id <> '' AND NOT (COALESCE(data, '{}'::jsonb) ? 'terminalExecution')
          THEN jsonb_build_object('terminalExecution', jsonb_build_object(
            'version', 1,
            'jobId', id,
            'leaseId', lease_id,
            'leaseExpiresAt', COALESCE(lease_expires_at::text, ''),
            'terminalStatus', $2::text,
            'recordedAt', $6::timestamptz::text
          )) ELSE '{}'::jsonb END
    WHERE id IN (SELECT id FROM finalization_owner
      WHERE status NOT IN ('completed', 'failed', 'cancelled')
      AND job_type = $12::text
      AND $2::text IN ('completed', 'failed', 'cancelled')
      AND ((lease_id = '' AND $11::text = '') OR (lease_id = $11::text AND lease_expires_at > clock_timestamp())))
    RETURNING id, job_type, status, payload, checkpoint, progress, progress_events,
              result, error, started_at, updated_at, heartbeat_at, completed_at,
              shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
  `, [
    String(job.id),
    String(job.status || "completed"),
    JSON.stringify(job.result || null),
    String(job.error || ""),
    completedAt,
    updatedAt,
    heartbeatAt,
    JSON.stringify(job.progress || null),
    JSON.stringify(Array.isArray(job.progressEvents) ? job.progressEvents : []),
    String(job.outcome || ""),
    String(job.leaseId || ""),
    String(job.type || "")
  ]);
}

async function upsertJobWithClient(client, job = {}, {
  dateOrNull = defaultDateOrNull,
  expectedVersion = undefined,
  allowFailedRetry = false,
  allowLeaseRevocation = false
} = {}) {
  if (!job?.id) return;
  return client.query(`
      INSERT INTO wiki_jobs (
        id, job_type, status, payload, checkpoint, progress, progress_events,
        result, error, started_at, updated_at, heartbeat_at, completed_at,
        shutdown_at, shutdown_reason, data, version, lease_id, lease_expires_at, outcome
      )
      SELECT
        $1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb,
        $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17, $18, $19, $20
      WHERE $2::text <> 'financing-radar-scan' OR ($23::boolean AND $3::text = 'cancelled')
      ON CONFLICT (id) DO UPDATE SET
        job_type = EXCLUDED.job_type,
        status = EXCLUDED.status,
        payload = EXCLUDED.payload,
        checkpoint = EXCLUDED.checkpoint,
        progress = EXCLUDED.progress,
        progress_events = EXCLUDED.progress_events,
        result = EXCLUDED.result,
        error = EXCLUDED.error,
        started_at = EXCLUDED.started_at,
        updated_at = EXCLUDED.updated_at,
        heartbeat_at = EXCLUDED.heartbeat_at,
        completed_at = EXCLUDED.completed_at,
        shutdown_at = EXCLUDED.shutdown_at,
        shutdown_reason = EXCLUDED.shutdown_reason,
        data = EXCLUDED.data || jsonb_build_object('version', wiki_jobs.version + 1),
        version = wiki_jobs.version + 1,
        lease_id = EXCLUDED.lease_id,
        lease_expires_at = EXCLUDED.lease_expires_at,
        outcome = EXCLUDED.outcome
      WHERE ($21::bigint IS NULL OR wiki_jobs.version = $21::bigint)
        AND wiki_jobs.job_type = EXCLUDED.job_type
        AND (wiki_jobs.job_type <> 'financing-radar-scan'
          OR ($23::boolean AND EXCLUDED.status = 'cancelled' AND EXCLUDED.job_type = wiki_jobs.job_type))
        AND ($23::boolean OR wiki_jobs.lease_id = ''
          OR (wiki_jobs.lease_id = EXCLUDED.lease_id AND wiki_jobs.lease_expires_at > clock_timestamp()))
        AND (
          wiki_jobs.status = EXCLUDED.status
          OR (wiki_jobs.status = 'queued' AND EXCLUDED.status IN ('running', 'failed', 'cancelled'))
          OR (wiki_jobs.status = 'running' AND EXCLUDED.status IN ('completed', 'failed', 'cancelled'))
          OR ($22::boolean AND wiki_jobs.status = 'failed' AND EXCLUDED.status = 'queued')
        )
      RETURNING id, job_type, status, payload, checkpoint, progress, progress_events,
                result, error, started_at, updated_at, heartbeat_at, completed_at,
                shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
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
      Number(job.version || 0),
      String(job.leaseId || ""),
      dateOrNull(job.leaseExpiresAt),
      String(job.outcome || ""),
      expectedVersion === undefined ? null : Number(expectedVersion),
      allowFailedRetry === true,
      allowLeaseRevocation === true
  ]);
}

async function upsertLeasedJobWithClient(client, job, options = {}) {
  const duration = Number(options.leaseDurationMs);
  if (job.status !== "running" || !job.leaseId || !Number.isSafeInteger(duration) || duration <= 0) {
    throw Object.assign(new Error("任务续租参数无效"), { code: "JOB_LEASE_INVALID" });
  }
  if (["heartbeat", "shutdown"].includes(options.persistenceKind)) {
    return updateLeasedJobMetadataWithClient(client, job, options);
  }
  const existing = await client.query("SELECT id FROM wiki_jobs WHERE id=$1 FOR UPDATE", [job.id]);
  if (!existing.rows?.length && options.expectedVersion !== undefined) return { rows: [], rowCount: 0 };
  const clock = await client.query(`WITH lease_clock AS MATERIALIZED (SELECT clock_timestamp() AS at)
    SELECT at::text, (at + $1::bigint * interval '1 millisecond')::text AS expires FROM lease_clock`, [duration]);
  const time = clock.rows[0];
  return upsertJobWithClient(client, { ...job, updatedAt: time.at, heartbeatAt: time.at, leaseExpiresAt: time.expires }, options);
}

async function updateLeasedJobMetadataWithClient(client, job, options) {
  const shutdownAt = options.dateOrNull?.(job.shutdownAt) || null;
  return client.query(`WITH lease_clock AS MATERIALIZED (SELECT clock_timestamp() AS at)
    UPDATE wiki_jobs SET version=version+1,
      updated_at=lease_clock.at, heartbeat_at=lease_clock.at,
      lease_expires_at=lease_clock.at+$5::bigint*interval '1 millisecond',
      shutdown_at=CASE WHEN $9::text='shutdown' THEN COALESCE($6::timestamptz,lease_clock.at) ELSE shutdown_at END,
      shutdown_reason=CASE WHEN $9::text='shutdown' THEN $7::text ELSE shutdown_reason END,
      data=COALESCE(data,'{}'::jsonb)||jsonb_build_object(
        'version',version+1,'updatedAt',lease_clock.at::text,'heartbeatAt',lease_clock.at::text,
        'leaseExpiresAt',(lease_clock.at+$5::bigint*interval '1 millisecond')::text)
        ||CASE WHEN $9::text='shutdown' THEN jsonb_build_object(
          'shutdownAt',COALESCE($6::timestamptz,lease_clock.at)::text,'shutdownReason',$7::text) ELSE '{}'::jsonb END
    FROM lease_clock WHERE wiki_jobs.id=$1 AND wiki_jobs.job_type=$2 AND wiki_jobs.status='running'
      AND wiki_jobs.lease_id=$3 AND wiki_jobs.lease_expires_at>lease_clock.at
      AND ($4::bigint IS NULL OR wiki_jobs.version=$4::bigint)
      AND wiki_jobs.payload=$8::jsonb
    RETURNING id,job_type,status,payload,checkpoint,progress,progress_events,result,error,
      started_at,updated_at,heartbeat_at,completed_at,shutdown_at,shutdown_reason,version,
      lease_id,lease_expires_at,outcome`, [job.id, job.type || "", job.leaseId,
    options.expectedVersion === undefined ? null : Number(options.expectedVersion), options.leaseDurationMs,
    shutdownAt, job.shutdownReason || "", JSON.stringify(job.payload || {}), options.persistenceKind]);
}

function defaultDateOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

module.exports = { finalizeJobWithClient, upsertJobWithClient, upsertLeasedJobWithClient };
