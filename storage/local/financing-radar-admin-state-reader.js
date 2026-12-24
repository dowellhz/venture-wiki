"use strict";

function createLocalFinancingRadarAdminStateReader({
  readState,
  appendAuditEvent = async () => {}
} = {}) {
  if (!readState) throw new Error("readState is required");

  async function readStatusState(options = {}) {
    await appendAuditEvent("financing.radar.local_status_projection_read", {
      actor: "financing-radar-admin-service",
      candidateLimit: options.candidateLimit,
      runLimit: options.runLimit
    });
    const state = await readState();
    return structuredClone({
      entries: Array.isArray(state?.entries) ? state.entries : [],
      financingRadar: state?.financingRadar || {}
    });
  }

  return { readStatusState };
}

module.exports = {
  createLocalFinancingRadarAdminStateReader
};
