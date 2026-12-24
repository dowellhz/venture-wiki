"use strict";

// Count each currently published company once. Bound JSON reads by updated_at
// and compare the stored UTC ISO timestamps without casting legacy strings.
const chinese = `
  SELECT data->>'createdAt' AS created
  FROM wiki_entries
  WHERE entry_type='公司' AND status='已发布'
    AND updated_at >= statement_timestamp() - interval '8 days'
`;
const overseas = `
  SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created
  FROM wiki_us_companies
  WHERE status='已发布' AND created_at >= statement_timestamp() - interval '8 days'
`;

function utcText(expression) {
  return `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

function publicationMetricsSql(domain) {
  if (!["cn", "overseas"].includes(domain)) throw new TypeError("Unknown company directory");
  return `(WITH bounds AS (
    SELECT date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS midnight
  ), windows AS (
    SELECT ${utcText("midnight")} AS today_start,
           ${utcText("midnight - interval '24 hours'")} AS yesterday_start,
           ${utcText("statement_timestamp() - interval '24 hours'")} AS day_ago,
           ${utcText("statement_timestamp() - interval '48 hours'")} AS two_days_ago,
           ${utcText("statement_timestamp() - interval '192 hours'")} AS baseline_start,
           ${utcText("statement_timestamp()")} AS observed
    FROM bounds
  )
  SELECT jsonb_build_object(
    'today', count(*) FILTER (WHERE created >= today_start),
    'yesterday', count(*) FILTER (WHERE created >= yesterday_start AND created < today_start),
    'last24h', count(*) FILTER (WHERE created >= day_ago),
    'last48h', count(*) FILTER (WHERE created >= two_days_ago),
    'previous7d', count(*) FILTER (WHERE created >= baseline_start AND created < day_ago)
  ) FROM (${domain === "cn" ? chinese : overseas}) publications CROSS JOIN windows
  WHERE created BETWEEN baseline_start AND observed)`;
}

module.exports = { publicationMetricsSql };
