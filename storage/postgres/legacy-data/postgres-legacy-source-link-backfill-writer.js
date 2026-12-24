"use strict";

const { removeUndefinedValues } = require("./legacy-audit-utils.js");

function createPostgresLegacySourceLinkBackfillWriter({
  readEntryById = null,
  commitEntrySourceLinkMaintenance = null
} = {}) {
  async function applySourceLinkBackfill(entryId, patch = {}, { client = null } = {}) {
    const id = String(entryId || "").trim();
    const entryPatch = removeUndefinedValues(patch.entryPatch || {});
    const sourcePatches = Array.isArray(patch.sourcePatches) ? patch.sourcePatches : [];
    if (!id || (!Object.keys(entryPatch).length && !sourcePatches.length)) {
      return { ok: true, entryId: id, changed: false };
    }
    if (client) throw new Error("Legacy source-link backfill no longer accepts a raw SQL client");
    if (typeof readEntryById !== "function" || typeof commitEntrySourceLinkMaintenance !== "function") {
      throw new Error("Legacy source-link backfill requires the revision-fenced Entry/Source command");
    }
    const entry = await readEntryById(id);
    if (!entry) return { ok: false, entryId: id, changed: false, error: "Entry not found" };
    return commitEntrySourceLinkMaintenance({
      entryId: id,
      expectedRevision: entry.entryRevision,
      entryPatch,
      sourcePatches,
      actor: "legacy-data-backfill",
      reason: "Legacy source-link backfill",
      source: "legacy_source_link_backfill"
    });
  }

  return { applySourceLinkBackfill };
}

module.exports = {
  createPostgresLegacySourceLinkBackfillWriter
};
