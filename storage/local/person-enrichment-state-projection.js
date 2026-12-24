"use strict";

async function readLocalPersonEntriesProjection({
  readState,
  appendAuditEvent = async () => {},
  actor = "person-enrichment-service",
  operation = "read",
  detail = {}
} = {}) {
  if (typeof readState !== "function") throw new Error("readState is required");
  const state = await readState();
  const projection = {
    entries: structuredClone(Array.isArray(state?.entries) ? state.entries : [])
  };
  await appendAuditEvent("person.enrichment.local_entries_projection_read", {
    actor,
    operation,
    entryCount: projection.entries.length,
    ...detail
  });
  return projection;
}

module.exports = {
  readLocalPersonEntriesProjection
};
