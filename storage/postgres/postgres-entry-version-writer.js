"use strict";
const { buildEntryVersionSnapshot, summarizeEntryVersionDiff } = require("../../entry/entry-version-service.js");
const { buildEntryVersionId } = require("./postgres-entry-version-id.js");

// The caller owns the transaction and, for updates, the entry row lock.
async function writeEntryVersionWithClient(client, { entry, actor = "", reason = "", source = "", diff = null }) {
  const current = await client.query(`SELECT version_no, snapshot FROM wiki_entry_versions
    WHERE entry_id = $1 ORDER BY version_no DESC LIMIT 1`, [entry.id]);
  const previous = current.rows?.[0];
  const previousVersionNo = Number(previous?.version_no || 0);
  const versionNo = previousVersionNo + 1;
  const id = buildEntryVersionId(entry.id, versionNo);
  const snapshot = buildEntryVersionSnapshot(entry);
  const versionDiff = diff || summarizeEntryVersionDiff(previous?.snapshot || null, snapshot);
  await client.query(`INSERT INTO wiki_entry_versions
    (id, entry_id, version_no, snapshot, diff, reason, actor, source, created_at)
    VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, now())`,
  [id, entry.id, versionNo, JSON.stringify(snapshot),
    versionDiff ? JSON.stringify({ ...versionDiff, previousVersionNo }) : null, reason, actor, source]);
  return { ok: true, id, entryId: entry.id, versionNo, diff: versionDiff };
}
module.exports = { writeEntryVersionWithClient };
