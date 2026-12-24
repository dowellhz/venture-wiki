"use strict";

const SUPPORTED_COLLECTIONS = new Set(["jobs", "sources"]);

function createPostgresExternalizationMigrationStore({
  collection,
  query,
  readJobs,
  isEnabled,
  close
} = {}) {
  const allowedCollection = String(collection || "").trim();
  if (!SUPPORTED_COLLECTIONS.has(allowedCollection)) {
    throw new TypeError("jobs or sources migration collection is required");
  }
  if (allowedCollection === "jobs" && typeof readJobs !== "function") {
    throw new TypeError("readJobs is required");
  }
  if (allowedCollection === "sources" && typeof query !== "function") {
    throw new TypeError("query is required");
  }

  async function readMaintenanceCollection(requestedCollection) {
    if (requestedCollection !== allowedCollection) {
      throw Object.assign(new Error("Migration store collection is out of scope"), {
        code: "MIGRATION_COLLECTION_OUT_OF_SCOPE"
      });
    }
    if (allowedCollection === "jobs") return readJobs();
    const result = await query(`
      SELECT data
      FROM wiki_sources_core
      ORDER BY created_at ASC NULLS LAST, id
    `);
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  }

  return Object.freeze({
    isEnabled: typeof isEnabled === "function" ? isEnabled : () => false,
    close: typeof close === "function" ? close : async () => {},
    readMaintenanceCollection
  });
}

module.exports = { createPostgresExternalizationMigrationStore };
