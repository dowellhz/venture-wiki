"use strict";

const { Result } = require("../../../shared/result.js");

async function linkPublishedRadarCandidatesWithClient(client, { executionLease, draftId, entry, prepareLinks }) {
  if (entry.type !== "公司") return Result.ok({ linked: 0 });
  const jobId = executionLease?.jobId || "";
  const job = jobId ? (await client.query("SELECT id, payload FROM wiki_jobs WHERE id=$1", [jobId])).rows[0] : null;
  const expectedKey = job?.payload?.radarTask?.candidateKey || "";
  const selected = await client.query(`SELECT candidate_key, data FROM wiki_financing_radar_candidates
    WHERE ($1::text <> '' AND data->>'autoIngestJobId'=$1)
      OR data->>'autoIngestDraftId'=$2
      OR ($3::text <> '' AND candidate_key=$3)
    ORDER BY candidate_key FOR UPDATE`, [jobId, draftId, expectedKey]);
  if (typeof prepareLinks !== "function") {
    if (selected.rows.length || job) return Result.fail("发布缺少雷达关联策略", { code: "RADAR_PUBLICATION_POLICY_REQUIRED" });
    return Result.ok({ linked: 0 });
  }
  if (!jobId) {
    const boundIds = [...new Set(selected.rows.map(row => row.data.autoIngestJobId).filter(Boolean))].sort();
    if (boundIds.length) {
      const active = await client.query("SELECT id FROM wiki_jobs WHERE id=ANY($1::text[]) AND status IN ('queued','running') ORDER BY id FOR UPDATE", [boundIds]);
      if (active.rows.length) return Result.fail("关联候选仍有活跃入库任务，不能通过无租约发布抢占", { code: "RADAR_CANDIDATE_JOB_ACTIVE" });
    }
  }
  const publishedAt = (await client.query("SELECT clock_timestamp() AS at")).rows[0].at;
  const prepared = prepareLinks({ publishedAt: new Date(publishedAt).toISOString(), candidates: selected.rows.map(row => ({ ...row.data, storageKey: row.candidate_key })), job, draftId, entry });
  if (!prepared.ok) return prepared;
  for (const link of prepared.links) {
    await client.query(`UPDATE wiki_financing_radar_candidates SET
      data=data || $2::jsonb, status=$2::jsonb->>'status', auto_ingest_status=$2::jsonb->>'autoIngestStatus',
      workflow_stage=$2::jsonb #>> '{workflow,stage}', workflow_outcome=$2::jsonb #>> '{workflow,outcome}',
      blocking_code='', next_action='', next_action_at=NULL, lease_id='', lease_expires_at=NULL,
      version=version+1, updated_at=clock_timestamp()
      WHERE candidate_key=$1`, [link.candidateKey, JSON.stringify(link.patch)]);
  }
  return Result.ok({ linked: prepared.links.length });
}

module.exports = { linkPublishedRadarCandidatesWithClient };
