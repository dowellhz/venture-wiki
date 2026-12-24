"use strict";
function createPostgresRemediationStatusStore({ query }) {
  async function readRemediationStatusSnapshot({ afterFindingId = "", limit = 10 } = {}) {
    if (typeof afterFindingId !== "string" || afterFindingId.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
      throw new TypeError("Invalid remediation status page");
    }
    const result = await query(`WITH targets AS (
      SELECT finding.id, finding.status, finding.data, entry.id AS entry_id, entry.data->>'title' AS title, entry.data->'sourceIds' AS source_ids
      FROM wiki_lint_findings finding JOIN wiki_entries entry ON entry.id=finding.target_id
      WHERE finding.data->>'targetType'='entry' AND entry.data->>'type'='公司' AND entry.data->>'status'='已发布'
        AND finding.target_type='entry' AND finding.data->>'targetId'=finding.target_id
        AND EXISTS (SELECT 1 FROM wiki_financing_radar_candidates c WHERE c.data->>'autoIngestEntryId'=entry.id)
        AND finding.id COLLATE "C" > $1 COLLATE "C"
      ORDER BY finding.id COLLATE "C" LIMIT $2
    ), items AS (
      SELECT (target.data->>'status'=target.status AND target.data->>'id'=target.id) AS "projectionValid", target.id AS "findingId", target.entry_id AS "entryId", target.title,
        (SELECT count(DISTINCT value)::int FROM jsonb_array_elements_text(COALESCE(target.source_ids,'[]'::jsonb))) AS "expectedSourceCount",
        (SELECT count(*)::int FROM wiki_sources_core source WHERE source.id IN (SELECT jsonb_array_elements_text(COALESCE(target.source_ids,'[]'::jsonb)))) AS "sourceCount",
        jsonb_build_object('id',target.id,'status',target.status,'targetId',target.entry_id,'targetType','entry',
          'category',target.data->>'category','detail',jsonb_build_object('semanticReviewStatus',CASE WHEN target.data #>> '{detail,semanticReview,repairExecutionId}'=target.data #>> '{detail,remediationApplied,executionId}' THEN left(target.data #>> '{detail,semanticReview,status}',32) ELSE NULL END,'missingFields',COALESCE((SELECT jsonb_agg(value) FROM
            (SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(target.data #> '{detail,missingFields}')='array'
              THEN target.data #> '{detail,missingFields}' ELSE '[]'::jsonb END) LIMIT 16) fields),'[]'::jsonb))) AS finding,
        (SELECT count(*)::int FROM wiki_financing_radar_candidates c WHERE c.data->>'autoIngestEntryId'=target.entry_id) AS "bindingCount",
        (SELECT min(c.data->>'autoIngestTaskId') FROM wiki_financing_radar_candidates c
          WHERE c.data->>'autoIngestEntryId'=target.entry_id AND c.workflow_outcome='published') AS "businessTaskId",
        (EXISTS (SELECT 1 FROM wiki_jobs old WHERE old.job_type='wiki-lint-remediation' AND old.payload->>'findingId'=target.id)
          OR EXISTS (SELECT 1 FROM wiki_lint_executions old WHERE old.data->>'findingId'=target.id
            AND old.data->>'mode'='auto_remediation' AND COALESCE(old.data->>'stage','') <> 'planned')) AS "hasHistory",
        COALESCE((SELECT jsonb_agg(chain) FROM (
          SELECT marker.value AS marker,
            CASE WHEN job.id IS NULL THEN NULL ELSE jsonb_build_object('id',job.id,'type',job.job_type,'status',job.status,
              'payload',job.payload,'leaseExpiresAt',job.lease_expires_at,
              'code',left(COALESCE(job.result->>'code',''),200),
              'error',left(COALESCE(NULLIF(job.result->>'error',''),job.error,''),500)) END AS job,
            CASE WHEN record.status='completed' AND record.namespace='wiki-lint-remediation-result-v1'
              AND record.owner_type='entry' AND record.owner_id=target.entry_id AND record.design_version='1'
              AND record.data->>'jobId'=job.id AND record.data->>'findingId'=target.id
              AND record.data->>'entryId'=target.entry_id AND record.data->>'targetField'=marker.value->>'targetField'
              AND record.input_revision=record.data->>'inputRevision' AND record.data->>'version'='1'
              THEN jsonb_build_object('inputRevision',record.input_revision,'outcome',record.data->'outcome') ELSE NULL END AS record
          FROM wiki_app_state marker LEFT JOIN wiki_jobs job ON job.id=marker.value->>'headJobId'
          LEFT JOIN wiki_pipeline_stage_checkpoints record ON record.task_id='wiki-lint-remediation-result-v1:' || job.id
          WHERE marker.key LIKE 'lint-remediation-chain-v1:%' AND marker.value->>'findingId'=target.id
            AND COALESCE(marker.value->>'migratedToField','')=''
          ORDER BY marker.key COLLATE "C" LIMIT 17
        ) chain),'[]'::jsonb) AS chains
      FROM targets target
    ) SELECT clock_timestamp() AS "observedAt",
      COALESCE((SELECT value->'remediationEnabled'='true'::jsonb FROM wiki_app_state WHERE key='lintConfig'),false) AS enabled,
      COALESCE((SELECT jsonb_agg(items ORDER BY "findingId" COLLATE "C") FROM items),'[]'::jsonb) AS items`, [afterFindingId, limit + 1]);
    const row = result.rows?.[0];
    if (!row || !Array.isArray(row.items)) throw new Error("Remediation status unavailable");
    return { observedAt: new Date(row.observedAt).toISOString(), enabled: row.enabled === true, items: row.items.slice(0, limit),
      hasMore: row.items.length > limit, nextCursor: row.items.length > limit ? row.items[limit - 1].findingId : "" };
  }
  return { readRemediationStatusSnapshot };
}
module.exports = { createPostgresRemediationStatusStore };
