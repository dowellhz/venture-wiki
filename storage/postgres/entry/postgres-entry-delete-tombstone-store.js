"use strict";

const { findMatchingCompanyEntry } = require("../postgres-entry-merge-utils.js");
const { Result } = require("../../../shared/result.js");
const { inferOrigin } = require("../../../ingest/ingest-job-protocol.js");

async function recordEntryDeleteTombstoneWithClient(client, entry = {}, deletedAt = new Date()) {
  const identity = deletionIdentity(entry);
  if (!identity.id) return;
  await client.query(`INSERT INTO wiki_entry_delete_tombstones
    (entry_id, entry_type, title, entry_identity, deleted_at)
    VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)
    ON CONFLICT (entry_id) DO UPDATE SET
      entry_type=EXCLUDED.entry_type, title=EXCLUDED.title,
      entry_identity=EXCLUDED.entry_identity, deleted_at=EXCLUDED.deleted_at`, [
    identity.id, identity.type || "", identity.title || "", JSON.stringify(identity), normalizeDateIso(deletedAt)
  ]);
}

async function rejectAutomaticRadarPublicationForDeletedIdentityWithClient(client, {
  executionLease = null,
  candidateExecution = null,
  entry = {}
} = {}) {
  if (entry?.type !== "公司") return Result.ok({ deletedIdentityChecked: false });
  if (!await isAutomaticRadarPublication(client, { executionLease, candidateExecution })) {
    return Result.ok({ deletedIdentityChecked: false });
  }
  const tombstones = await readEntryDeleteTombstonesWithClient(client, { lock: true });
  const matched = matchingTombstones(tombstones, deletionIdentity(entry));
  if (!matched.length) return Result.ok({ deletedIdentityChecked: true });
  return Result.fail("该公司已被删除，迟到的雷达发布不能重建档案", {
    code: "RADAR_PUBLICATION_DELETED_IDENTITY",
    conflict: true,
    retryable: false,
    deletedEntryIds: matched.map(item => item.id)
  });
}

async function readEntryDeleteTombstonesWithClient(client, { lock = false } = {}) {
  const result = await client.query(`SELECT entry_id, entry_identity
    FROM wiki_entry_delete_tombstones
    ORDER BY entry_id${lock ? " FOR SHARE" : ""}`);
  return (result.rows || []).map(row => ({
    ...deletionIdentity(row.entry_identity || {}),
    id: String(row.entry_id || row.entry_identity?.id || "").trim()
  })).filter(item => item.id);
}

async function isAutomaticRadarPublication(client, { executionLease, candidateExecution }) {
  if (candidateExecution) return true;
  const jobId = String(executionLease?.jobId || "").trim();
  if (!jobId) return false;
  const job = (await client.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [jobId])).rows?.[0];
  const payload = job?.payload || {};
  return Boolean(payload.radarTask)
    || payload.origin === "financing_radar"
    || inferOrigin(payload) === "financing_radar";
}

function matchingTombstones(tombstones = [], entry = {}) {
  const exact = tombstones.filter(item => item.id === entry.id);
  if (entry.type !== "公司") return exact;
  const companyTombstones = tombstones.filter(item => item.type === "公司");
  const match = findMatchingCompanyEntry(companyTombstones, entry);
  if (!match || exact.some(item => item.id === match.id)) return exact;
  return [...exact, match];
}

function deletionIdentity(entry = {}) {
  return {
    id: String(entry?.id || "").trim(),
    title: String(entry?.title || "").trim(),
    type: String(entry?.type || "").trim(),
    status: String(entry?.status || (entry?.type === "公司" ? "已发布" : "")).trim(),
    companyAliases: stringList(entry?.companyAliases),
    aliases: stringList(entry?.aliases),
    companyIntroData: entry?.companyIntroData?.basicInfo ? {
      basicInfo: { "公司名称": String(entry.companyIntroData.basicInfo["公司名称"] || "").trim() }
    } : undefined
  };
}

function stringList(value) {
  return [...new Set((Array.isArray(value) ? value : []).map(item => String(item || "").trim()).filter(Boolean))];
}

function normalizeDateIso(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : new Date().toISOString();
}

module.exports = {
  recordEntryDeleteTombstoneWithClient,
  rejectAutomaticRadarPublicationForDeletedIdentityWithClient,
  readEntryDeleteTombstonesWithClient,
  deletionIdentity
};
