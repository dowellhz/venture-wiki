const { factAuditRetentionSql } = require("../postgres/quality/postgres-fact-audit-queue-store.js");
const { remediationRetentionSql } = require("../postgres/quality/postgres-remediation-queue-store.js");
const { classificationRetentionParams, classificationRetentionSql } = require("../postgres/company/postgres-classification-retention.js");
"use strict";

const { radarRecoveryRetentionSql } = require("../postgres/radar/postgres-radar-job-recovery-store.js");

function createWikiJobCleanupStore({ query }) {
  if (typeof query !== "function") throw new TypeError("query is required");

  async function readCleanupPreview(options) {
    const cutoff = new Date(options.nowMs - options.maxAgeMs).toISOString();
    const staleCutoff = new Date(options.nowMs - options.staleRunningMs).toISOString();
    const terminal = await query(`
      WITH terminal_jobs AS (
        SELECT id, data, result,
          (
            status = 'failed'
            AND job_type = 'ingest-materials'
            AND payload->>'entryType' = '行业'
          ) AS protected_industry_failure,
          ROW_NUMBER() OVER (
            PARTITION BY (
              status = 'failed'
              AND job_type = 'ingest-materials'
              AND payload->>'entryType' = '行业'
            )
            ORDER BY COALESCE(completed_at, updated_at, started_at) DESC NULLS LAST, id
          ) AS retention_rank,
          COALESCE(completed_at, updated_at, started_at) AS terminal_at
        FROM wiki_jobs WHERE status IN ('completed', 'failed', 'cancelled')
          AND ${radarRecoveryRetentionSql()}
          AND ${classificationRetentionSql()}
          AND ${factAuditRetentionSql()}
          AND ${remediationRetentionSql()}
      )
      SELECT COUNT(*)::int AS jobs,
        COALESCE(SUM(pg_column_size(data)), 0)::bigint AS data_bytes,
        COALESCE(MAX(pg_column_size(data)), 0)::int AS max_data_bytes,
        COUNT(*) FILTER (WHERE result->>'resultRef' <> '')::int AS result_refs
      FROM terminal_jobs
      WHERE terminal_at < $1::timestamptz
        OR (protected_industry_failure AND retention_rank > $3::int)
        OR (NOT protected_industry_failure AND retention_rank > $2::int)
    `, [cutoff, options.maxCompleted, normalizedProtectedIndustryFailures(options), ...classificationRetentionParams(options), true]);
    const stale = await query(`
      SELECT COUNT(*)::int AS jobs FROM wiki_jobs
      WHERE status = 'running'
        AND COALESCE(shutdown_at, heartbeat_at, updated_at, started_at) < $1::timestamptz
    `, [staleCutoff]);
    return {
      terminal: terminal.rows?.[0] || { jobs: 0, data_bytes: "0", max_data_bytes: 0, result_refs: 0 },
      staleRunning: stale.rows?.[0] || { jobs: 0 }
    };
  }

  async function readHeavyResultPreview(options) {
    const cutoff = new Date(options.nowMs - options.heavyResultMaxAgeMs).toISOString();
    const result = await query(`${heavyJobsCte()}
      SELECT COUNT(*)::int AS jobs,
        COALESCE(SUM((result->>'resultBytes')::bigint), 0)::bigint AS result_bytes
      FROM heavy_jobs WHERE terminal_at < $1::timestamptz OR heavy_rank > $2::int
    `, [cutoff, options.heavyResultMaxCompleted]);
    return result.rows?.[0] || { jobs: 0, result_bytes: "0" };
  }

  async function trimHeavyResults(options) {
    const cutoff = new Date(options.nowMs - options.heavyResultMaxAgeMs).toISOString();
    const trimmedAt = new Date(options.nowMs).toISOString();
    const result = await query(`${heavyJobsCte()},
      target AS (
        SELECT id, version, status, result_ref FROM heavy_jobs
        WHERE terminal_at < $1::timestamptz OR heavy_rank > $2::int
      ),
      updated AS (
        UPDATE wiki_jobs
        SET result = (COALESCE(result, '{}'::jsonb) - 'resultRef' - 'resultBytes')
              || jsonb_build_object('resultTrimmed', true, 'trimmedAt', $3::text),
            data = jsonb_set(data, '{result}',
              (COALESCE(data->'result', '{}'::jsonb) - 'resultRef' - 'resultBytes')
                || jsonb_build_object('resultTrimmed', true, 'trimmedAt', $3::text), true)
              || jsonb_build_object('version', wiki_jobs.version + 1),
            version = wiki_jobs.version + 1
        FROM target WHERE wiki_jobs.id = target.id
          AND wiki_jobs.version = target.version
          AND wiki_jobs.status = target.status
          AND wiki_jobs.status IN ('completed', 'failed', 'cancelled')
          AND wiki_jobs.result->>'resultRef' = target.result_ref
        RETURNING target.result_ref
      )
      SELECT result_ref FROM updated
    `, [cutoff, options.heavyResultMaxCompleted, trimmedAt]);
    return (result.rows || []).map((row) => row.result_ref).filter(Boolean);
  }

  async function readProspectusWorkflowArtifactReferences() {
    const result = await query(
      "SELECT checkpoint, result, data FROM wiki_jobs WHERE job_type = 'industry-prospectus-analysis'"
    );
    const paths = new Set();
    for (const row of result.rows || []) {
      collectProspectusArtifactPaths(row, paths);
    }
    return Array.from(paths);
  }

  return {
    readCleanupPreview,
    readHeavyResultPreview,
    readProspectusWorkflowArtifactReferences,
    trimHeavyResults
  };
}

function collectProspectusArtifactPaths(value, paths) {
  if (!value || typeof value !== "object") return;
  if (value.kind === "prospectus-workflow-artifact" && typeof value.path === "string") {
    paths.add(value.path);
  }
  for (const nested of Array.isArray(value) ? value : Object.values(value)) {
    collectProspectusArtifactPaths(nested, paths);
  }
}

function normalizedProtectedIndustryFailures(options = {}) {
  const value = Number(options.protectedIndustryFailures);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 20;
}

function heavyJobsCte() {
  return `WITH heavy_jobs AS (
    SELECT id, version, status, result, result->>'resultRef' AS result_ref,
      ROW_NUMBER() OVER (ORDER BY COALESCE(completed_at, updated_at, started_at) DESC NULLS LAST, id) AS heavy_rank,
      COALESCE(completed_at, updated_at, started_at) AS terminal_at
    FROM wiki_jobs
    WHERE status IN ('completed', 'failed', 'cancelled')
      AND ${radarRecoveryRetentionSql()}
      AND result->>'resultRef' <> ''
      AND (id LIKE 'job_financing_radar_%' OR job_type = 'financing-radar'
        OR job_type = 'us-company-radar-processing' OR payload->>'resultPersistence' = 'summary'
        OR payload->>'uploader' = '融资雷达后台' OR payload->>'channel' = '融资雷达')
  )`;
}

module.exports = { createWikiJobCleanupStore };
