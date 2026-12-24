"use strict";
// Internal retry writers persist canonical UTC ISO timestamps. Compare those
// without casting untrusted JSON; legacy/malformed values remain inspectable.
function createPostgresRunnableJobReader({ query, mapJobRow, normalizeStrings, normalizeLimit }) {
  async function readRunnableJobs(options = {}) {
    const clauses = [];
    const params = [];
    const statuses = normalizeStrings(options.statuses).length
      ? normalizeStrings(options.statuses)
      : ["queued", "running"];
    const types = normalizeStrings(options.types);
    params.push(statuses);
    clauses.push(`status = ANY($${params.length}::text[])`);
    if (types.length) {
      params.push(types);
      clauses.push(`job_type = ANY($${params.length}::text[])`);
    }
    const limit = normalizeLimit(options.limit || 500);
    const estimatedTypeCount = Math.max(1, types.length || 10);
    const perTypeLimit = Math.max(5, Math.ceil(limit / estimatedTypeCount));
    params.push(perTypeLimit);
    const rankLimitParam = `$${params.length}`;
    params.push(limit);
    const totalLimitParam = `$${params.length}`;
    const result = await query(`
      WITH eligible_jobs AS (
        SELECT id, job_type, status, payload, checkpoint, progress, progress_events,
               result, error, started_at, updated_at, heartbeat_at, completed_at,
               shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome,
               CASE WHEN status='queued'
                 AND payload->>'notBefore' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
                 AND (payload->>'notBefore') COLLATE "C" >
                   to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') COLLATE "C"
                 THEN 1 ELSE 0 END AS deferred_rank
        FROM wiki_jobs
        WHERE ${clauses.join(" AND ")}
      ), ranked_runnable_jobs AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY job_type ORDER BY deferred_rank ASC, updated_at ASC, id
        ) AS runnable_type_rank FROM eligible_jobs
      )
      SELECT id, job_type, status, payload, checkpoint, progress, progress_events,
             result, error, started_at, updated_at, heartbeat_at, completed_at,
             shutdown_at, shutdown_reason, version, lease_id, lease_expires_at, outcome
      FROM ranked_runnable_jobs
      WHERE runnable_type_rank <= ${rankLimitParam}
      ORDER BY deferred_rank ASC, runnable_type_rank ASC, updated_at ASC, id
      LIMIT ${totalLimitParam}
    `, params);
    return (result?.rows || []).map(mapJobRow);
  }

  return { readRunnableJobs };
}
module.exports = { createPostgresRunnableJobReader };
