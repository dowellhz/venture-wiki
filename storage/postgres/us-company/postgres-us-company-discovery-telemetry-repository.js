"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresUsCompanyDiscoveryTelemetryRepository({ query, withClient } = {}) {
  async function readDiscoveryQueryLedger() {
    const result = await query(`
      WITH outcomes AS (
        SELECT data->>'queryKey' AS query_key,
               COUNT(*) FILTER (WHERE status = 'entity_resolved')::int AS accepted_event_count,
               COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_event_count
        FROM wiki_us_company_discovery_events
        WHERE COALESCE(data->>'queryKey', '') <> ''
          AND first_seen_at >= now() - interval '30 days'
        GROUP BY data->>'queryKey'
      )
      SELECT ledger.query_key, ledger.family, ledger.query_text, ledger.run_count,
             ledger.result_count, ledger.new_event_count, ledger.consecutive_failures,
             ledger.last_run_at, ledger.data,
             COALESCE(outcomes.accepted_event_count, 0)::int AS accepted_event_count,
             COALESCE(outcomes.rejected_event_count, 0)::int AS rejected_event_count
      FROM wiki_us_company_discovery_query_ledger ledger
      LEFT JOIN outcomes ON outcomes.query_key = ledger.query_key
      ORDER BY ledger.query_key
    `);
    return (result?.rows || []).map((row) => ({
      queryKey: row.query_key,
      family: row.family,
      queryText: row.query_text,
      runCount: Number(row.run_count || 0),
      resultCount: Number(row.result_count || 0),
      newEventCount: Number(row.new_event_count || 0),
      acceptedEventCount: Number(row.accepted_event_count || 0),
      rejectedEventCount: Number(row.rejected_event_count || 0),
      consecutiveFailures: Number(row.consecutive_failures || 0),
      consecutiveZeroResultRuns: Number(row.data?.consecutiveZeroResultRuns || 0),
      lastResultCount: Number(row.data?.resultCount || 0),
      lastRunAt: row.last_run_at || ""
    }));
  }

  async function readDiscoverySourceHealth() {
    const result = await query(`
      WITH outcomes AS (
        SELECT data->>'sourceId' AS source_id,
               COUNT(*) FILTER (WHERE status = 'entity_resolved')::int AS accepted_event_count,
               COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_event_count
        FROM wiki_us_company_discovery_events
        WHERE COALESCE(data->>'sourceId', '') <> ''
          AND first_seen_at >= now() - interval '30 days'
        GROUP BY data->>'sourceId'
      )
      SELECT health.source_id, health.source_type, health.source_url, health.run_count,
             health.success_count, health.fetched_count, health.new_event_count,
             health.consecutive_failures, health.average_latency_ms, health.last_run_at,
             health.next_retry_at, health.data,
             COALESCE(outcomes.accepted_event_count, 0)::int AS accepted_event_count,
             COALESCE(outcomes.rejected_event_count, 0)::int AS rejected_event_count
      FROM wiki_us_company_discovery_source_health health
      LEFT JOIN outcomes ON outcomes.source_id = health.source_id
      ORDER BY health.source_id
    `);
    return (result?.rows || []).map((row) => ({
      sourceId: row.source_id,
      sourceType: row.source_type,
      sourceUrl: row.source_url,
      runCount: Number(row.run_count || 0),
      successCount: Number(row.success_count || 0),
      fetchedCount: Number(row.fetched_count || 0),
      newEventCount: Number(row.new_event_count || 0),
      acceptedEventCount: Number(row.accepted_event_count || 0),
      rejectedEventCount: Number(row.rejected_event_count || 0),
      consecutiveFailures: Number(row.consecutive_failures || 0),
      averageLatencyMs: Number(row.average_latency_ms || 0),
      lastRunAt: row.last_run_at || "",
      nextRetryAt: row.next_retry_at || "",
      lastError: row.data?.error || "",
      httpStatus: Number(row.data?.httpStatus || 0),
      skipped: row.data?.skipped || ""
    }));
  }

  async function recordDiscoverySourceHealth(record = {}) {
    const result = await query(`
      INSERT INTO wiki_us_company_discovery_source_health (
        source_id, source_type, source_url, run_count, success_count,
        fetched_count, new_event_count, consecutive_failures,
        average_latency_ms, last_run_at, next_retry_at, data
      )
      VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
      ON CONFLICT (source_id) DO UPDATE SET
        source_type = EXCLUDED.source_type,
        source_url = EXCLUDED.source_url,
        run_count = wiki_us_company_discovery_source_health.run_count + 1,
        success_count = wiki_us_company_discovery_source_health.success_count + EXCLUDED.success_count,
        fetched_count = wiki_us_company_discovery_source_health.fetched_count + EXCLUDED.fetched_count,
        new_event_count = wiki_us_company_discovery_source_health.new_event_count + EXCLUDED.new_event_count,
        consecutive_failures = CASE WHEN EXCLUDED.success_count > 0 THEN 0
          ELSE wiki_us_company_discovery_source_health.consecutive_failures + 1 END,
        average_latency_ms = ROUND(
          (wiki_us_company_discovery_source_health.average_latency_ms
            * wiki_us_company_discovery_source_health.run_count + EXCLUDED.average_latency_ms)
          / (wiki_us_company_discovery_source_health.run_count + 1)
        ),
        last_run_at = EXCLUDED.last_run_at,
        next_retry_at = EXCLUDED.next_retry_at,
        data = wiki_us_company_discovery_source_health.data || EXCLUDED.data
      RETURNING source_id
    `, [
      record.sourceId, record.sourceType || "", record.sourceUrl || "",
      record.ok ? 1 : 0, Number(record.fetched || 0), Number(record.newEvents || 0),
      record.ok ? 0 : 1, Number(record.latencyMs || 0), record.lastRunAt,
      record.nextRetryAt || null, JSON.stringify(record)
    ]);
    return { recorded: Boolean(result?.rows?.length) };
  }

  async function recordDiscoveryQueryRuns(records = []) {
    if (!records.length) return { recorded: 0 };
    const write = async (tx) => {
      for (const record of records) {
        await tx.query(`
          INSERT INTO wiki_us_company_discovery_query_ledger (
            query_key, family, query_text, run_count, result_count,
            new_event_count, consecutive_failures, last_run_at, data
          )
          VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8::jsonb)
          ON CONFLICT (query_key) DO UPDATE SET
            family = EXCLUDED.family,
            query_text = EXCLUDED.query_text,
            run_count = wiki_us_company_discovery_query_ledger.run_count + 1,
            result_count = wiki_us_company_discovery_query_ledger.result_count + EXCLUDED.result_count,
            new_event_count = wiki_us_company_discovery_query_ledger.new_event_count + EXCLUDED.new_event_count,
            consecutive_failures = CASE WHEN EXCLUDED.consecutive_failures > 0
              THEN wiki_us_company_discovery_query_ledger.consecutive_failures + 1 ELSE 0 END,
            last_run_at = EXCLUDED.last_run_at,
            data = EXCLUDED.data || jsonb_build_object(
              'consecutiveZeroResultRuns',
              CASE WHEN EXCLUDED.result_count = 0
                THEN COALESCE((wiki_us_company_discovery_query_ledger.data->>'consecutiveZeroResultRuns')::int, 0) + 1
                ELSE 0 END
            )
        `, [
          record.queryKey, record.family, record.queryText,
          Number(record.resultCount || 0), Number(record.newEventCount || 0),
          record.failed ? 1 : 0, record.lastRunAt, JSON.stringify({
            ...record,
            consecutiveZeroResultRuns: Number(record.resultCount || 0) === 0 ? 1 : 0
          })
        ]);
      }
    };
    if (typeof withClient === "function") {
      await withClient((client) => withTransaction(client, write));
    } else {
      await write({ query });
    }
    return { recorded: records.length };
  }

  return {
    readDiscoveryQueryLedger,
    readDiscoverySourceHealth,
    recordDiscoveryQueryRuns,
    recordDiscoverySourceHealth
  };
}

module.exports = { createPostgresUsCompanyDiscoveryTelemetryRepository };
