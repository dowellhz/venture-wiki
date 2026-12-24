"use strict";

const { ENTRY_PUBLICATION_EFFECTS_JOB_TYPE } = require("../../../entry/entry-publication-effects-service.js");

async function recordPublicationEffectsWithClient(client, {
  publicationEffects,
  draftId,
  entryId,
  entryRevision,
  relatedIdMap = {},
  stableHash
}) {
  if (!publicationEffects) return null;
  const payload = {
    ...publicationEffects, entryId,
    event: { ...publicationEffects.event, entryId, draftId },
    effects: (publicationEffects.effects || []).map(effect => ({
      ...effect,
      ...(effect.kind === "ceo-recovery" ? { entryRevision } : {}),
      ...(effect.personIds ? { personIds: effect.personIds.map(id => relatedIdMap[id] || id) } : {})
    }))
  };
  const id = `job_publication_${stableHash({ draftId, entryId })}`;
  const job = { id, type: ENTRY_PUBLICATION_EFFECTS_JOB_TYPE, status: "queued", payload, version: 1 };
  const inserted = await client.query(`INSERT INTO wiki_jobs (id, job_type, status, payload, version, data)
    VALUES ($1, $2, 'queued', $3::jsonb, 1, $4::jsonb) ON CONFLICT (id) DO NOTHING
    RETURNING job_type, payload = $3::jsonb AS same_payload`,
  [id, job.type, JSON.stringify(payload), JSON.stringify(job)]);
  const identity = inserted.rows?.[0] || (await client.query(
    "SELECT job_type, payload = $2::jsonb AS same_payload FROM wiki_jobs WHERE id=$1 FOR SHARE",
    [id, JSON.stringify(payload)]
  )).rows?.[0];
  if (identity?.job_type !== ENTRY_PUBLICATION_EFFECTS_JOB_TYPE || identity.same_payload !== true) {
    throw Object.assign(new Error("发布后联动任务身份冲突"), {
      code: "PUBLICATION_EFFECTS_JOB_IDENTITY_CONFLICT"
    });
  }
  return id;
}

module.exports = { recordPublicationEffectsWithClient };
