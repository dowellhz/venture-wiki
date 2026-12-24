"use strict";

function createPostgresFactAuditStatusStore({ query }) {
  async function readFactAuditStatusSnapshot({ afterEntryId = "", limit = 50 } = {}) {
    if (typeof afterEntryId !== "string" || afterEntryId.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid fact audit status page");
    const result = await query(`WITH targets AS (
      SELECT entry.id, entry.data->>'title' AS title, entry.data->'sourceIds' AS source_ids FROM wiki_entries entry
      WHERE entry.data->>'type'='公司' AND entry.data->>'status'='已发布'
        AND entry.id COLLATE "C" > $1 COLLATE "C"
        AND EXISTS (SELECT 1 FROM wiki_financing_radar_candidates c WHERE c.data->>'autoIngestEntryId'=entry.id AND c.workflow_outcome='published')
      ORDER BY entry.id COLLATE "C" LIMIT $2
    ), items AS (
      SELECT entry.id AS "entryId", entry.title,
        (SELECT COUNT(DISTINCT source_ids.value)::int FROM jsonb_array_elements_text(COALESCE(entry.source_ids,'[]'::jsonb)) AS source_ids(value)) AS "expectedSourceCount",
        (SELECT COUNT(*)::int FROM wiki_sources_core source WHERE source.id IN (SELECT jsonb_array_elements_text(COALESCE(entry.source_ids,'[]'::jsonb)))) AS "sourceCount",
        (SELECT COUNT(*)::int FROM wiki_financing_radar_candidates c WHERE c.data->>'autoIngestEntryId'=entry.id) AS "bindingCount",
        (SELECT MIN(c.data->>'autoIngestTaskId') FROM wiki_financing_radar_candidates c WHERE c.data->>'autoIngestEntryId'=entry.id) AS "businessTaskId",
        marker.value AS marker, record.data->>'reviewDesignVersion' AS "reviewDesignVersion",
        CASE WHEN job.id IS NULL THEN NULL ELSE jsonb_build_object('id',job.id,'type',job.job_type,'status',job.status,
          'entryId',job.payload->>'entryId','businessTaskId',job.payload->>'businessTaskId',
          'attempt',job.payload->'attempt','retryLimit',job.payload->'retryLimit','retryDeadline',job.payload->>'retryDeadline',
          'notBefore',job.payload->>'notBefore','leaseExpiresAt',job.lease_expires_at,
          'code',left(COALESCE(job.result->>'code',''),200),'error',left(COALESCE(NULLIF(job.result->>'error',''),job.error,''),500)) END AS job,
        CASE WHEN job.id IS NULL AND record.status='completed' AND record.namespace='wiki-lint-fact-audit-result-v1'
          AND record.owner_type='entry' AND record.owner_id=entry.id AND record.design_version='1'
          AND record.data->>'jobId'=marker.value->>'headJobId' AND record.data->>'entryId'=entry.id
          AND record.data->>'version'='1' AND record.input_revision=record.data->>'inputRevision'
          THEN jsonb_build_object('jobId',record.data->>'jobId','inputRevision',record.input_revision,
            'reviewDesignVersion',record.data->>'reviewDesignVersion') ELSE NULL END AS "retainedRecord",
        (COALESCE(marker.value->>'headJobId','') <> '' OR EXISTS (SELECT 1 FROM wiki_jobs legacy
          WHERE legacy.job_type='wiki-lint-fact-audit' AND legacy.payload->>'entryId'=entry.id)) AS "hasHistory",
        CASE WHEN record.status='completed' AND record.namespace='wiki-lint-fact-audit-result-v1' AND record.owner_type='entry'
          AND record.owner_id=entry.id AND record.design_version='1' AND record.data->>'jobId'=marker.value->>'headJobId'
          AND record.data->>'entryId'=entry.id AND record.data->>'version'='1' AND record.input_revision=record.data->>'inputRevision'
          THEN record.input_revision ELSE NULL END AS "reviewedInputRevision"
      FROM targets entry
      LEFT JOIN wiki_app_state marker ON marker.key='fact-audit-chain-v1:' || encode(sha256(convert_to(entry.id,'UTF8')),'hex')
      LEFT JOIN wiki_jobs job ON job.id=marker.value->>'headJobId'
      LEFT JOIN wiki_pipeline_stage_checkpoints record
        ON record.task_id='wiki-lint-fact-audit-result-v1:' || (marker.value->>'headJobId')
    ) SELECT statement_timestamp() AS "observedAt", COALESCE((SELECT jsonb_agg(items ORDER BY "entryId" COLLATE "C") FROM items),'[]'::jsonb) AS items`, [afterEntryId, limit + 1]);
    const row = result?.rows?.[0];
    if (!row || !Array.isArray(row.items)) throw new Error("Fact audit status observation unavailable");
    return { observedAt: new Date(row.observedAt).toISOString(), items: row.items.slice(0, limit),
      hasMore: row.items.length > limit, nextCursor: row.items.length > limit ? row.items[limit - 1].entryId : "" };
  }
  return { readFactAuditStatusSnapshot };
}
module.exports = { createPostgresFactAuditStatusStore };
