"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { isDeepStrictEqual } = require("node:util");

function createPostgresMaterialArchiveIntegrityUpgradeStore({ withClient, stableHash } = {}) {
  if (typeof withClient !== "function" || typeof stableHash !== "function") {
    throw new TypeError("withClient and stableHash are required");
  }

  async function readLegacyMaterialArchives({ afterId = "", limit = 100 } = {}) {
    const size = normalizeLimit(limit);
    const result = await withClient(client => client.query(`SELECT id,data FROM wiki_sources_core
      WHERE id>$1 AND COALESCE(data->>'archivePath','')<>''
        AND COALESCE(data->>'archiveRevision','')=''
        AND COALESCE(data->>'archiveContentHash','')=''
      ORDER BY id LIMIT $2`, [String(afterId || ""), size]));
    const sources = (result.rows || []).map(row => ({ ...(row.data || {}), id: row.id }));
    return Result.ok({ sources, nextAfterId: sources.at(-1)?.id || String(afterId || ""), hasMore: sources.length === size });
  }

  async function bindMaterialArchiveIntegrity({ source = {}, archiveContentHash = "" } = {}) {
    if (!source.id || !source.archivePath || source.archiveRevision
      || !/^[a-f0-9]{64}$/.test(archiveContentHash)) return invalid();
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const current = (await tx.query("SELECT id,data FROM wiki_sources_core WHERE id=$1 FOR UPDATE", [source.id])).rows?.[0];
      if (!current || current.id !== source.id || !isDeepStrictEqual(current.data, source)) {
        return rollback(conflict());
      }
      const next = { ...source, archiveContentHash };
      const updated = await tx.query(`UPDATE wiki_sources_core SET data=$2::jsonb,content_hash=$3,synced_at=now()
        WHERE id=$1 AND data=$4::jsonb
          AND COALESCE(data->>'archiveRevision','')=''
          AND COALESCE(data->>'archiveContentHash','')=''
        RETURNING id,data`, [source.id, JSON.stringify(next), stableHash(next), JSON.stringify(source)]);
      if (!updated.rows?.length) return rollback(conflict());
      return Result.ok({ source: updated.rows[0].data });
    })).catch(error => Result.fail(error));
  }

  return { readLegacyMaterialArchives, bindMaterialArchiveIntegrity };
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 200) {
    throw Object.assign(new Error("材料归档升级批次必须为 1 到 200"), {
      code: "MATERIAL_ARCHIVE_UPGRADE_LIMIT_INVALID"
    });
  }
  return number;
}
function invalid() { return Result.fail("材料归档升级回执无效", { code: "MATERIAL_ARCHIVE_UPGRADE_RECEIPT_INVALID" }); }
function conflict() { return Result.fail("材料来源在摘要绑定前已变化", {
  code: "MATERIAL_ARCHIVE_UPGRADE_SOURCE_CONFLICT", retryable: true
}); }

module.exports = { createPostgresMaterialArchiveIntegrityUpgradeStore };
