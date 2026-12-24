const { Result } = require("../../shared/result.js");
const { withTransaction } = require("../../shared/unit-of-work.js");

function createPostgresAuditStore({
  query,
  withClient,
  dateOrNull = defaultDateOrNull
} = {}) {
  async function recordAuditEvent(event = {}) {
    if (!event?.id || !event?.type) return Result.fail("audit event required");
    try {
      await insertAuditEvent(query, event, dateOrNull);
      return { ok: true };
    } catch (error) {
      return Result.fail(error.message);
    }
  }

  async function recordAuditEventWithClient(client, event = {}) {
    if (typeof client?.query !== "function") throw new Error("transaction client is required");
    if (!event?.id || !event?.type) throw new Error("audit event required");
    await insertAuditEvent(client.query.bind(client), event, dateOrNull);
    return { ok: true };
  }

  async function importAuditEvents(events = []) {
    const normalizedEvents = (events || []).filter((event) => event?.id && event?.type);
    if (!normalizedEvents.length) return { ok: true, imported: 0 };
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        let imported = 0;
        for (const event of normalizedEvents) {
          await tx.query(`
            INSERT INTO wiki_audit_events (id, event_type, event_at, detail)
            VALUES ($1, $2, $3, $4::jsonb)
            ON CONFLICT (id) DO UPDATE SET
              event_type = EXCLUDED.event_type,
              event_at = EXCLUDED.event_at,
              detail = EXCLUDED.detail
          `, [
            String(event.id),
            String(event.type || ""),
            dateOrNull(event.at) || new Date().toISOString(),
            JSON.stringify(event.detail || {})
          ]);
          imported += 1;
        }
        return { ok: true, imported };
      }).catch((error) => ({ ok: false, error: error.message, imported: 0 }))
    ));
  }

  async function readAuditEvents(limit = 20) {
    const requestedLimit = Math.max(1, Math.min(Number(limit) || 20, 5000));
    const result = await query(`
      SELECT id, event_type, event_at, detail
      FROM wiki_audit_events
      ORDER BY event_at DESC, id DESC
      LIMIT $1
    `, [requestedLimit]);
    return (result?.rows || []).map(auditRowToEvent);
  }

  async function readTokenUsageAuditEvents({ days = 7, limit = 0 } = {}) {
    const safeDays = Number(days);
    const requestedLimit = Math.max(0, Math.min(Number(limit) || 0, 100000));
    const params = [];
    const filters = ["event_type = 'model.token_usage'"];
    if (Number.isFinite(safeDays) && safeDays > 0) {
      params.push(Math.max(1, safeDays));
      filters.push(`event_at >= now() - make_interval(days => $${params.length})`);
    }
    const limitClause = requestedLimit ? `LIMIT $${params.push(requestedLimit)}` : "";
    const result = await query(`
      SELECT id, event_type, event_at, detail
      FROM wiki_audit_events
      WHERE ${filters.join(" AND ")}
      ORDER BY event_at DESC, id DESC
      ${limitClause}
    `, params);
    return (result?.rows || []).map(auditRowToEvent);
  }

  async function readTokenUsageGrandTotals() {
    const result = await query(`
      SELECT usage_type AS type,
             operation,
             input_tokens::text,
             output_tokens::text,
             total_tokens::text,
             calls::text
      FROM wiki_token_usage_totals
      ORDER BY usage_type, operation
    `);
    return (result?.rows || []).map((row) => ({
      type: row.type || "",
      operation: row.operation || "",
      inputTokens: Number(row.input_tokens || 0),
      outputTokens: Number(row.output_tokens || 0),
      totalTokens: Number(row.total_tokens || 0),
      calls: Number(row.calls || 0)
    }));
  }
  const readTokenUsageAuditAggregates = readTokenUsageGrandTotals;

  async function readTokenUsagePeriodAggregates({ days = 7 } = {}) {
    const safeDays = Math.max(1, Math.min(365, Number(days) || 7));
    const result = await query(`
      SELECT bucket_start AS event_at,
             usage_domain AS domain,
             operation,
             SUM(input_tokens)::text AS input_tokens,
             SUM(output_tokens)::text AS output_tokens,
             SUM(total_tokens)::text AS total_tokens,
             SUM(calls)::text AS calls
      FROM wiki_token_usage_hourly
      WHERE bucket_start >= now() - make_interval(days => $1)
      GROUP BY bucket_start, usage_domain, operation
      ORDER BY bucket_start DESC
    `, [safeDays]);
    return (result?.rows || []).map((row) => ({
      at: row.event_at ? new Date(row.event_at).toISOString() : "",
      domain: row.domain || "",
      type: row.domain || "",
      operation: row.operation || "",
      inputTokens: Number(row.input_tokens || 0),
      outputTokens: Number(row.output_tokens || 0),
      totalTokens: Number(row.total_tokens || 0),
      calls: Number(row.calls || 0)
    }));
  }

  async function readTokenUsagePeriodCoverage({ days = 7 } = {}) {
    const safeDays = Math.max(1, Math.min(365, Number(days) || 7));
    const result = await query(`
      SELECT MIN(bucket_start) AS starts_at,
             now() - make_interval(days => $1) AS requested_from
      FROM wiki_token_usage_hourly
    `, [safeDays]);
    const row = result?.rows?.[0] || {};
    const startsAt = row.starts_at ? new Date(row.starts_at).toISOString() : "";
    const requestedFrom = row.requested_from ? new Date(row.requested_from).toISOString() : "";
    return {
      startsAt,
      requestedFrom,
      complete: Boolean(startsAt && requestedFrom && Date.parse(startsAt) <= Date.parse(requestedFrom))
    };
  }

  return {
    recordAuditEvent,
    recordAuditEventWithClient,
    importAuditEvents,
    readAuditEvents,
    readTokenUsageAuditEvents,
    readTokenUsageGrandTotals,
    readTokenUsageAuditAggregates,
    readTokenUsagePeriodAggregates,
    readTokenUsagePeriodCoverage
  };
}

async function insertAuditEvent(runQuery, event, dateOrNull) {
  await runQuery(`
    INSERT INTO wiki_audit_events (id, event_type, event_at, detail)
    VALUES ($1, $2, $3, $4::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      event_type = EXCLUDED.event_type,
      event_at = EXCLUDED.event_at,
      detail = EXCLUDED.detail
  `, [
    String(event.id),
    String(event.type || ""),
    dateOrNull(event.at) || new Date().toISOString(),
    JSON.stringify(event.detail || {})
  ]);
}

function auditRowToEvent(row = {}) {
  return {
    id: row.id,
    type: row.event_type || "",
    at: row.event_at ? new Date(row.event_at).toISOString() : "",
    detail: row.detail || {}
  };
}

function defaultDateOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

module.exports = {
  createPostgresAuditStore,
  auditRowToEvent
};
