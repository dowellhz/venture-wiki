"use strict";

const SOURCE_HAS_WIKI_REFERENCE_SQL = `
  SELECT EXISTS (
    SELECT 1
    FROM (
      SELECT data FROM wiki_entries
      UNION ALL
      SELECT data FROM wiki_drafts
    ) AS records
    WHERE COALESCE(records.data->'sourceIds', '[]'::jsonb) ? $1
  ) AS linked
`;

async function lockSourceLinkWritesWithClient(client) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["wiki-source-link-writes"]);
}

async function lockSourceIdsWithClient(client, sourceIds = []) {
  for (const sourceId of Array.from(new Set((sourceIds || []).map((value) => String(value || "").trim()).filter(Boolean))).sort()) {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceId]);
  }
}

module.exports = {
  SOURCE_HAS_WIKI_REFERENCE_SQL,
  lockSourceIdsWithClient,
  lockSourceLinkWritesWithClient
};
