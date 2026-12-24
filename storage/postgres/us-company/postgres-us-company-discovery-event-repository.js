"use strict";
const { publicationMetricsSql } = require("../radar/publication-metrics.js");

function createPostgresUsCompanyDiscoveryEventRepository({ query } = {}) {
  async function upsertDiscoveryEvent(event = {}) {
    const result = await query(`
      INSERT INTO wiki_us_company_discovery_events (
        id, event_key, status, company_name, source_url, normalized_url,
        first_seen_at, last_seen_at, data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
      ON CONFLICT (event_key) WHERE event_key <> '' DO UPDATE SET
        status = wiki_us_company_discovery_events.status,
        company_name = CASE WHEN EXCLUDED.company_name <> '' THEN EXCLUDED.company_name
          ELSE wiki_us_company_discovery_events.company_name END,
        source_url = CASE WHEN EXCLUDED.source_url <> '' THEN EXCLUDED.source_url
          ELSE wiki_us_company_discovery_events.source_url END,
        normalized_url = CASE WHEN EXCLUDED.normalized_url <> '' THEN EXCLUDED.normalized_url
          ELSE wiki_us_company_discovery_events.normalized_url END,
        last_seen_at = GREATEST(wiki_us_company_discovery_events.last_seen_at, EXCLUDED.last_seen_at),
        data = wiki_us_company_discovery_events.data || jsonb_strip_nulls(EXCLUDED.data - 'status') ||
          jsonb_build_object(
            'id', wiki_us_company_discovery_events.id,
            'firstSeenAt', wiki_us_company_discovery_events.first_seen_at,
            'occurrenceCount',
            COALESCE((wiki_us_company_discovery_events.data->>'occurrenceCount')::int, 1) + 1
          )
      RETURNING data, (xmax = 0) AS inserted
    `, [
      event.id, event.eventKey, event.status, event.companyName,
      event.sourceUrl, event.normalizedUrl, event.firstSeenAt,
      event.lastSeenAt, JSON.stringify(event)
    ]);
    return {
      event: result?.rows?.[0]?.data || event,
      inserted: Boolean(result?.rows?.[0]?.inserted)
    };
  }

  async function readDiscoveryEventByKey(eventKey = "") {
    const result = await query(`
      SELECT data FROM wiki_us_company_discovery_events
      WHERE event_key = $1 LIMIT 1
    `, [eventKey]);
    return result?.rows?.[0]?.data || null;
  }

  async function readDiscoveryEventMetrics() {
    const result = await query(`
      SELECT
        ${publicationMetricsSql("overseas")} AS publications,
        (SELECT MAX(created_at) FROM wiki_us_companies WHERE status='已发布') AS latest_publication_at,
        (SELECT COUNT(*)::int FROM wiki_us_companies WHERE status='已发布' AND created_at >= now() - interval '24 hours') AS published_last_24h,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'discovered')::int AS discovered,
        COUNT(*) FILTER (WHERE status IN ('extracted', 'entity_resolved'))::int AS extracted,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE first_seen_at >= now() - interval '24 hours')::int AS new_last_24h,
        COUNT(*) FILTER (
          WHERE first_seen_at >= now() - interval '7 days'
            AND status IN ('extracted', 'entity_resolved')
        )::int AS extracted_last_7d,
        COUNT(*) FILTER (
          WHERE first_seen_at >= now() - interval '7 days' AND status = 'rejected'
        )::int AS rejected_last_7d
      FROM wiki_us_company_discovery_events
    `);
    const row = result?.rows?.[0] || {};
    return {
      ...(row.publications ? { publications: row.publications } : {}),
      latestPublicationAt: row.latest_publication_at instanceof Date
        ? row.latest_publication_at.toISOString() : row.latest_publication_at || "",
      publishedLast24h: Number(row.published_last_24h || 0),
      total: Number(row.total || 0),
      discovered: Number(row.discovered || 0),
      extracted: Number(row.extracted || 0),
      rejected: Number(row.rejected || 0),
      failed: Number(row.failed || 0),
      newLast24h: Number(row.new_last_24h || 0),
      extractedLast7d: Number(row.extracted_last_7d || 0),
      rejectedLast7d: Number(row.rejected_last_7d || 0)
    };
  }

  async function claimDiscoveryEvents({
    limit = 10,
    staleAfterMinutes = 30,
    fairSharePerSource = 2,
    outcomeWindowDays = 30
  } = {}) {
    const result = await query(`
      WITH source_outcomes AS (
        SELECT data->>'sourceId' AS source_id,
               COUNT(*) FILTER (WHERE status IN ('extracted', 'entity_resolved'))::int AS accepted,
               COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
        FROM wiki_us_company_discovery_events
        WHERE first_seen_at >= now() - make_interval(days => $4)
          AND COALESCE(data->>'sourceId', '') <> ''
        GROUP BY data->>'sourceId'
      ), ranked_claimable AS (
        SELECT event.id, event.first_seen_at,
               ROW_NUMBER() OVER (
                 PARTITION BY COALESCE(event.data->>'sourceId', '')
                 ORDER BY event.first_seen_at ASC
               ) AS source_rank,
               CASE WHEN COALESCE(outcomes.accepted, 0) + COALESCE(outcomes.rejected, 0) >= 10
                 THEN COALESCE(outcomes.accepted, 0)::numeric
                   / (COALESCE(outcomes.accepted, 0) + COALESCE(outcomes.rejected, 0))
                 ELSE 0.5
               END AS acceptance_rate
        FROM wiki_us_company_discovery_events event
        LEFT JOIN source_outcomes outcomes
          ON outcomes.source_id = COALESCE(event.data->>'sourceId', '')
        WHERE event.status = 'discovered'
           OR (event.status = 'failed' AND COALESCE((event.data->>'nextRetryAt')::timestamptz, now()) <= now())
           OR (
             event.status = 'extracting'
             AND COALESCE((event.data->>'processingStartedAt')::timestamptz, event.last_seen_at)
               <= now() - make_interval(mins => $2)
           )
      ), selected AS (
        SELECT id FROM ranked_claimable
        ORDER BY
          CASE WHEN source_rank <= $3 THEN 0 ELSE 1 END,
          CASE WHEN source_rank <= $3 THEN source_rank ELSE 2147483647 END,
          acceptance_rate DESC,
          first_seen_at ASC
        LIMIT $1
      ), claimable AS (
        SELECT event.id
        FROM wiki_us_company_discovery_events event
        INNER JOIN selected ON selected.id = event.id
        FOR UPDATE OF event SKIP LOCKED
      )
      UPDATE wiki_us_company_discovery_events AS event
      SET status = 'extracting',
          data = event.data || jsonb_build_object(
            'status', 'extracting',
            'processingStartedAt', now(),
            'processingAttemptId', event.id || ':' ||
              floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text || ':' || random()::text,
            'attemptCount', COALESCE((event.data->>'attemptCount')::int, 0) + 1
          )
      FROM claimable
      WHERE event.id = claimable.id
      RETURNING event.data
    `, [
      Math.max(1, Number(limit || 10)),
      Math.max(1, Number(staleAfterMinutes || 30)),
      Math.max(1, Number(fairSharePerSource || 2)),
      Math.max(1, Number(outcomeWindowDays || 30))
    ]);
    return (result?.rows || []).map((row) => row.data);
  }

  async function updateDiscoveryEventProcessing(eventKey = "", patch = {}) {
    const status = String(patch.status || "").trim();
    const result = await query(`
      UPDATE wiki_us_company_discovery_events
      SET status = $2::text,
          company_name = CASE WHEN $3::text <> '' THEN $3::text ELSE company_name END,
          data = data || $4::jsonb || jsonb_build_object('status', $2::text)
      WHERE event_key = $1
      RETURNING data
    `, [eventKey, status, String(patch.companyName || ""), JSON.stringify(patch)]);
    return result?.rows?.[0]?.data || null;
  }

  async function updateDiscoveryEventProcessingOwned(eventKey = "", processingAttemptId = "", patch = {}) {
    const status = String(patch.status || "").trim();
    const result = await query(`
      UPDATE wiki_us_company_discovery_events
      SET status = $3::text,
          company_name = CASE WHEN $4::text <> '' THEN $4::text ELSE company_name END,
          data = data || $5::jsonb || jsonb_build_object('status', $3::text)
      WHERE event_key = $1
        AND status = 'extracting'
        AND data->>'processingAttemptId' = $2
      RETURNING data
    `, [eventKey, processingAttemptId, status, String(patch.companyName || ""), JSON.stringify(patch)]);
    return result?.rows?.[0]?.data || null;
  }

  async function commitDiscoveryEventModelExecution(eventKey = "", processingAttemptId = "", execution = {}, options = {}) {
    const expectedRevision = Number(options.expectedRevision || 0);
    const next = { ...execution, revision: expectedRevision + 1 };
    const result = await query(`
      UPDATE wiki_us_company_discovery_events
      SET data = jsonb_set(data, '{modelExecution}', $4::jsonb, true)
      WHERE event_key = $1
        AND status = 'extracting'
        AND data->>'processingAttemptId' = $2
        AND COALESCE((data #>> '{modelExecution,revision}')::int, 0) = $3
      RETURNING data
    `, [eventKey, processingAttemptId, expectedRevision, JSON.stringify(next)]);
    const event = result?.rows?.[0]?.data;
    return event
      ? { ok: true, event, execution: event.modelExecution || next, revision: expectedRevision + 1 }
      : { ok: false, code: "US_DISCOVERY_EVENT_OWNER_CONFLICT", retryable: false,
        error: "US discovery event execution ownership or revision changed" };
  }

  return {
    claimDiscoveryEvents,
    commitDiscoveryEventModelExecution,
    readDiscoveryEventByKey,
    readDiscoveryEventMetrics,
    updateDiscoveryEventProcessing,
    updateDiscoveryEventProcessingOwned,
    upsertDiscoveryEvent
  };
}

module.exports = { createPostgresUsCompanyDiscoveryEventRepository };
