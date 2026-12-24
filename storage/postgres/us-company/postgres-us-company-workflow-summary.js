"use strict";
const { US_COMPANY_OPERATIONAL_CTE } = require("./postgres-us-company-operational-projection.js");

async function readUsCompanyWorkflowGroups(query) {
  const result = await query(`
    WITH ${US_COMPANY_OPERATIONAL_CTE}, inputs AS (
      SELECT jsonb_build_object(
        'status', status, 'ingestStatus', data->>'ingestStatus',
        'enrichmentStatus', data->>'enrichmentStatus', 'entityReviewStatus', data->>'entityReviewStatus',
        'ingestAttempts', data->'ingestAttempts',
        'ingestRetryExhaustedAt', CASE WHEN COALESCE(data->>'ingestRetryExhaustedAt', '') <> '' THEN 'present' ELSE '' END,
        'publishedEntryId', CASE WHEN COALESCE(data->>'publishedEntryId', '') <> '' THEN 'present' ELSE '' END,
        'publishedUsCompanyId', CASE WHEN COALESCE(data->>'publishedUsCompanyId', '') <> '' THEN 'present' ELSE '' END,
        'linkedEntryId', CASE WHEN COALESCE(data->>'linkedEntryId', '') <> '' THEN 'present' ELSE '' END,
        'publishCheckpoint', jsonb_build_object('status', data->'publishCheckpoint'->>'status'),
        'automationDecision', jsonb_build_object('action', COALESCE(data->'automationDecision'->>'action', data->'decision'->>'action'))
      ) AS projection,
      COALESCE(NULLIF(data->>'ingestStartedAt', ''), NULLIF(data->>'discoveredAt', ''), data->>'firstSeenAt') AS waiting_since
      FROM operational_candidates
    )
    SELECT projection, COUNT(*)::int AS count, MIN(waiting_since) AS oldest_at
    FROM inputs GROUP BY projection
  `);
  return result.rows || [];
}

module.exports = { readUsCompanyWorkflowGroups };
