"use strict";

const { writeAppStateValueWithClient } = require("../postgres-wiki-utils.js");

async function suppressDeletedEntryCandidatesWithClient(client, entry, {
  prepareSuppression, now, reason
} = {}) {
  await client.query("INSERT INTO wiki_app_state (key, value) VALUES ('financingRadar', '{}'::jsonb) ON CONFLICT (key) DO NOTHING");
  const meta = (await client.query("SELECT value FROM wiki_app_state WHERE key='financingRadar' FOR UPDATE")).rows[0]?.value || {};
  const selected = await client.query(`SELECT candidate_key, data FROM wiki_financing_radar_candidates
    WHERE data->>'entryId' = $1 OR data->>'autoIngestEntryId' = $1 ORDER BY candidate_key FOR UPDATE`, [entry.id]);
  if (!selected.rows.length) return { changed: 0 };
  const candidates = selected.rows.map(row => ({ ...row.data, storageKey: row.candidate_key }));
  const jobIds = [...new Set(candidates.map(candidate => candidate.autoIngestJobId).filter(Boolean))].sort();
  if (jobIds.length) {
    const jobs = await client.query("SELECT id, status FROM wiki_jobs WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE", [jobIds]);
    if (jobs.rows.some(job => ["queued", "running"].includes(job.status))) {
      throw Object.assign(new Error("关联雷达候选仍有活跃任务，请等待任务结束后重试删除"), { code: "RADAR_CANDIDATE_JOB_ACTIVE" });
    }
  }
  if (typeof prepareSuppression !== "function") throw new Error("雷达删除保护缺少领域转换函数");
  const suppressed = prepareSuppression({ ...meta, candidates }, entry, { entryId: entry.id, now, reason });
  if (!suppressed.changed) throw new Error("关联雷达候选无法建立删除保护，条目删除已取消");
  for (const candidate of suppressed.financingRadar.candidates) {
    if (!candidate.autoIngestSuppression?.blocked || candidate.autoIngestSuppression.entryId !== entry.id) {
      throw new Error("关联雷达候选的删除保护不完整，条目删除已取消");
    }
    await client.query(`UPDATE wiki_financing_radar_candidates SET
      status=$2, auto_ingest_status=$3, workflow_stage=$4, workflow_outcome=$5,
      blocking_code=$6, next_action='', next_action_at=NULL, updated_at=$7::timestamptz,
      lease_id='', lease_expires_at=NULL, version=version+1, data=$8::jsonb
      WHERE candidate_key=$1`, [candidate.storageKey, candidate.status, candidate.autoIngestStatus,
      candidate.workflow.stage, candidate.workflow.outcome, candidate.workflow.blockingCode || "", now, JSON.stringify(candidate)]);
  }
  await writeAppStateValueWithClient(client, "financingRadar", {
    ...meta, autoIngestSuppressions: suppressed.financingRadar.autoIngestSuppressions, updatedAt: now
  });
  return { changed: candidates.length };
}

module.exports = { suppressDeletedEntryCandidatesWithClient };
