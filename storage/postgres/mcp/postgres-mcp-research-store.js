"use strict";

const { ENTRY_STATES } = require("../../../entry/entry-state-machine.js");

// Read only published presentation records. Never join candidate or draft tables.
const RECORDS = `WITH records AS (
  SELECT 'entry:' || id AS resource_id, id, title, entry_type AS type, updated_at, data
  FROM wiki_entries WHERE status = $1
  UNION ALL
  SELECT 'us_company:' || id, id, title, 'US公司', updated_at, data
  FROM wiki_us_companies WHERE status = $1
)`;
const EVENTS = `${RECORDS}, events AS (
  SELECT r.resource_id || ':' || e.ordinality::text AS event_id,
    r.resource_id AS company_id, r.title, r.updated_at, e.value AS event
  FROM records r
  CROSS JOIN LATERAL jsonb_array_elements(CASE
    WHEN jsonb_typeof(r.data #> '{fundingProjection,formattedSections,融资历史,rounds}') = 'array'
    THEN r.data #> '{fundingProjection,formattedSections,融资历史,rounds}'
    ELSE '[]'::jsonb END) WITH ORDINALITY e(value, ordinality)
  WHERE r.type IN ('公司', 'US公司') AND e.value->>'type' = 'financing_round'
)`;
const EVENT_FILTER = `WHERE event->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}$'
  AND event->>'date' >= $2 AND event->>'date' <= $3
  AND ($4 = '' OR company_id LIKE $4 || ':%')`;

function createPostgresMcpResearchStore({ query }) {
  async function list({ query: text = "", type = "", library = "", after = "", limit = 20, reports = false }) {
    const pattern = `%${text.replace(/[%_\\]/g, char => `\\${char}`)}%`;
    const result = await query(`${RECORDS}
      SELECT resource_id, title, type, updated_at FROM records
      WHERE ($2 = '%%' OR title ILIKE $2 OR data->>'summary' ILIKE $2)
        AND ($3 = '' OR type = $3) AND ($4 = '' OR resource_id LIKE $4 || ':%')
        AND resource_id COLLATE "C" > $5
        AND (NOT $7::boolean OR (data ? 'weeklyFinancing' OR data ? 'financingTrend'))
        ORDER BY resource_id COLLATE "C" LIMIT $6`,
    [ENTRY_STATES.PUBLISHED, pattern, type, library, after, limit + 1, reports]);
    return result.rows;
  }
  async function evidence(kind, id, limit) {
    const sql = kind === "entry" ? `SELECT s.id, s.title, s.data
      FROM wiki_entries e JOIN wiki_sources_core s
      ON e.data->'sourceIds' ? s.id
      WHERE e.id = $2 AND e.status = $1 ORDER BY s.id LIMIT $3`
      : `SELECT s.id, s.title, s.url, s.data FROM wiki_us_companies e
      JOIN wiki_us_company_sources s ON s.company_id = e.id
      WHERE e.id = $2 AND e.status = $1 ORDER BY s.id LIMIT $3`;
    return (await query(sql, [ENTRY_STATES.PUBLISHED, id, limit + 1])).rows;
  }
  async function events({ start_date, end_date, library = "", after = "", limit = 20 }) {
    return (await query(`${EVENTS} SELECT * FROM events ${EVENT_FILTER}
      AND event_id COLLATE "C" > $5 ORDER BY event_id COLLATE "C" LIMIT $6`,
    [ENTRY_STATES.PUBLISHED, start_date, end_date, library, after, limit + 1])).rows;
  }
  async function aggregate({ start_date, end_date, library = "" }) {
    return (await query(`${EVENTS} SELECT COALESCE(event->>'round', '') AS round,
      count(*)::int AS event_count, count(DISTINCT company_id)::int AS company_count
      FROM events ${EVENT_FILTER} GROUP BY event->>'round' ORDER BY event_count DESC, round`,
    [ENTRY_STATES.PUBLISHED, start_date, end_date, library])).rows;
  }
  return { list, evidence, events, aggregate };
}

module.exports = { createPostgresMcpResearchStore };
