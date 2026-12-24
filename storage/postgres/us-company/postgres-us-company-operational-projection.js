"use strict";

// Decode retained candidate evidence once, then aggregate only operational data.
// jsonb fields preserve the existing -> / ->> semantics for legacy values.
const US_COMPANY_OPERATIONAL_CTE = `operational_candidates AS MATERIALIZED (
  SELECT candidate.status, candidate.updated_at, to_jsonb(fields) AS data
  FROM wiki_us_company_radar_candidates candidate
  CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(candidate.data)='object'
    THEN candidate.data ELSE '{}'::jsonb END) AS fields(
    "publishedEntryId" jsonb,
    "publishedUsCompanyId" jsonb,
    "linkedEntryId" jsonb,
    "matchStatus" jsonb,
    "enrichmentStatus" jsonb,
    "ingestStatus" jsonb,
    "sourceStrength" jsonb,
    "automationDecision" jsonb,
    "decision" jsonb,
    "enrichmentAttempts" jsonb,
    "enrichmentStartedAt" jsonb,
    "chinaCompanyReviewStatus" jsonb,
    "entityReviewStatus" jsonb,
    "ingestAttempts" jsonb,
    "ingestRetryExhaustedAt" jsonb,
    "publishCheckpoint" jsonb,
    "ingestStartedAt" jsonb,
    "ingestCompletedAt" jsonb,
    "archivedAt" jsonb,
    "evidenceRetryExhaustedAt" jsonb,
    "evidenceRefresh" jsonb,
    "discoveredAt" jsonb,
    "firstSeenAt" jsonb
  )
)`;

async function readUsCompanyRadarStatusMetrics({ query }) {
  const result = await query(`
    WITH ${US_COMPANY_OPERATIONAL_CTE}, reporting_window AS (
      SELECT to_char((statement_timestamp() - interval '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS cutoff,
             to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS latest
    ), candidate_metrics AS (
      SELECT *,
        status <> 'published_new'
        AND status <> 'linked_existing'
        AND status !~ '^archived'
        AND COALESCE(data->>'publishedEntryId', '') = ''
        AND COALESCE(data->>'publishedUsCompanyId', '') = ''
        AND NOT (
          COALESCE(data->>'linkedEntryId', '') <> ''
          AND COALESCE(data->>'matchStatus', '') = 'linked_existing'
        ) AS is_active,
        COALESCE(NULLIF(data->>'firstSeenAt', ''), NULLIF(data->>'discoveredAt', '')) AS discovered_at,
        (status = 'evidence_pending' AND COALESCE(data->>'evidenceRetryExhaustedAt', '') <> ''
          AND NOT (COALESCE(data #>> '{evidenceRefresh,sourceUrl}', '') <> ''
            AND COALESCE(data #>> '{evidenceRefresh,startedAt}', '') = '')) AS waiting_evidence
      FROM operational_candidates
    )
    SELECT
      COUNT(*)::int AS total_candidates,
      COUNT(*) FILTER (WHERE discovered_at BETWEEN cutoff AND latest)::int AS discovered_7d,
      COUNT(*) FILTER (WHERE status = 'published_new' AND data->>'ingestCompletedAt' BETWEEN cutoff AND latest
        AND (
          EXISTS (SELECT 1 FROM wiki_us_companies company
            WHERE company.id = candidate_metrics.data->>'publishedUsCompanyId' AND company.status = '已发布')
          OR EXISTS (SELECT 1 FROM wiki_entries entry
            WHERE entry.id = candidate_metrics.data->>'publishedEntryId' AND entry.status = '已发布'
              AND entry.entry_type = 'US公司')
        ))::int AS published_7d,
      COUNT(*) FILTER (WHERE status ~ '^archived' AND data->>'archivedAt' BETWEEN cutoff AND latest)::int AS archived_7d,
      COUNT(*) FILTER (WHERE is_active AND waiting_evidence)::int AS waiting_evidence,
      MIN(discovered_at) FILTER (WHERE is_active AND waiting_evidence) AS oldest_waiting_evidence_at,
      COUNT(*) FILTER (
        WHERE is_active
          AND status IN ('discovered', 'discovered_weak', 'enrichment_pending', 'low_confidence')
      )::int AS discovered,
      COUNT(*) FILTER (
        WHERE is_active
          AND data->>'enrichmentStatus' = 'succeeded'
      )::int AS enriched,
      COUNT(*) FILTER (
        WHERE is_active
          AND status = 'auto_publish_ready'
          AND COALESCE(data->>'linkedEntryId', '') = ''
          AND COALESCE(data->>'entityReviewStatus', '') <> 'required'
          AND COALESCE(data->>'ingestStatus', '') NOT IN ('queued', 'running', 'failed', 'cancelled')
          AND COALESCE(data->>'enrichmentStatus', '') NOT IN ('running', 'failed')
          AND COALESCE(data->>'ingestRetryExhaustedAt', '') = ''
          AND COALESCE(data #>> '{publishCheckpoint,status}', '') <> 'retry_exhausted'
      )::int AS ready,
      COUNT(*) FILTER (
        WHERE is_active AND (COALESCE(data->>'ingestRetryExhaustedAt', '') <> ''
          OR data #>> '{publishCheckpoint,status}' = 'retry_exhausted')
      )::int AS publish_retry_exhausted,
      COUNT(*) FILTER (
        WHERE is_active AND data->>'ingestStatus' IN ('queued', 'running')
      )::int AS ingesting,
      COUNT(*) FILTER (
        WHERE status = 'published_new'
          OR COALESCE(data->>'publishedEntryId', '') <> ''
          OR COALESCE(data->>'publishedUsCompanyId', '') <> ''
      )::int AS published,
      COUNT(*) FILTER (
        WHERE status = 'linked_existing'
          OR (
            COALESCE(data->>'linkedEntryId', '') <> ''
            AND COALESCE(data->>'matchStatus', '') = 'linked_existing'
            AND status <> 'published_new'
            AND COALESCE(data->>'publishedEntryId', '') = ''
            AND COALESCE(data->>'publishedUsCompanyId', '') = ''
          )
      )::int AS linked,
      COUNT(*) FILTER (WHERE status ~ '^archived')::int AS archived,
      COUNT(*) FILTER (
        WHERE is_active
          AND (
            status = 'failed'
            OR data->>'enrichmentStatus' = 'failed'
            OR data->>'ingestStatus' = 'failed'
          )
      )::int AS failed,
      COUNT(*) FILTER (
        WHERE is_active AND data->>'sourceStrength' = 'strong'
      )::int AS strong_source,
      COUNT(*) FILTER (
        WHERE is_active
          AND COALESCE(data #>> '{automationDecision,missing}', data #>> '{decision,missing}', '') LIKE '%公司定位%'
      )::int AS blocked_positioning,
      COUNT(*) FILTER (
        WHERE is_active
          AND COALESCE(data #>> '{automationDecision,missing}', data #>> '{decision,missing}', '') LIKE '%融资字段%'
      )::int AS blocked_funding,
      COUNT(*) FILTER (
        WHERE is_active
          AND COALESCE(data #>> '{automationDecision,missing}', data #>> '{decision,missing}', '') ~ '独立来源|强来源'
      )::int AS blocked_sources,
      COUNT(*) FILTER (
        WHERE is_active
          AND CASE
            WHEN COALESCE(data->>'enrichmentAttempts', '') ~ '^[0-9]+$' THEN (data->>'enrichmentAttempts')::int
            ELSE 0
          END >= 2
          AND COALESCE(data #>> '{automationDecision,missing}', data #>> '{decision,missing}', '') ~ '公司定位|融资字段|独立来源|强来源'
      )::int AS retry_exhausted,
      COUNT(*) FILTER (
        WHERE is_active
          AND data->>'enrichmentStatus' = 'running'
          AND COALESCE((data->>'enrichmentStartedAt')::timestamptz, updated_at) < now() - interval '30 minutes'
      )::int AS stale_running,
      COUNT(*) FILTER (WHERE status = 'archived_china_company')::int AS archived_china,
      COUNT(*) FILTER (WHERE data->>'chinaCompanyReviewStatus' IN ('confirmed', 'false_positive'))::int AS china_reviewed,
      COUNT(*) FILTER (WHERE data->>'chinaCompanyReviewStatus' = 'confirmed')::int AS china_confirmed,
      COUNT(*) FILTER (WHERE data->>'chinaCompanyReviewStatus' = 'false_positive')::int AS china_false_positive
    FROM candidate_metrics CROSS JOIN reporting_window
  `);
  const runResult = await query("SELECT COUNT(*)::int AS total_runs FROM wiki_us_company_radar_runs");
  const row = result?.rows?.[0] || {};
  const totalCandidates = Number(row.total_candidates || 0);
  const published = Number(row.published || 0);
  const linked = Number(row.linked || 0);
  const archived = Number(row.archived || 0);
  const reviewed = Number(row.china_reviewed || 0);
  const confirmed = Number(row.china_confirmed || 0);
  const falsePositive = Number(row.china_false_positive || 0);
  return {
    throughput: {
      discovered7d: Number(row.discovered_7d || 0),
      published7d: Number(row.published_7d || 0),
      archived7d: Number(row.archived_7d || 0),
      ready: Number(row.ready || 0),
      waitingEvidence: Number(row.waiting_evidence || 0),
      oldestWaitingEvidenceAt: row.oldest_waiting_evidence_at || null
    },
    active: Math.max(0, totalCandidates - published - linked - archived),
    discovered: Number(row.discovered || 0),
    enriched: Number(row.enriched || 0),
    ready: Number(row.ready || 0),
    publishRetryExhausted: Number(row.publish_retry_exhausted || 0),
    ingesting: Number(row.ingesting || 0),
    published,
    linked,
    archived,
    failed: Number(row.failed || 0),
    totalCandidates,
    strongSource: Number(row.strong_source || 0),
    blockingReasons: {
      positioning: Number(row.blocked_positioning || 0),
      funding: Number(row.blocked_funding || 0),
      sources: Number(row.blocked_sources || 0),
      retryExhausted: Number(row.retry_exhausted || 0),
      staleRunning: Number(row.stale_running || 0)
    },
    totalRuns: Number(runResult?.rows?.[0]?.total_runs || 0),
    chinaCompanyClassification: {
      archived: Number(row.archived_china || 0),
      reviewed,
      confirmed,
      falsePositive,
      accuracy: reviewed ? Number((confirmed / reviewed).toFixed(4)) : null,
      falsePositiveRate: reviewed ? Number((falsePositive / reviewed).toFixed(4)) : null,
      hasReviewedSamples: reviewed > 0
    }
  };
}

module.exports = { US_COMPANY_OPERATIONAL_CTE, readUsCompanyRadarStatusMetrics };
