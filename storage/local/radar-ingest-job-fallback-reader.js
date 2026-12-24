"use strict";

const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createRadarIngestJobFallbackReader({
  readState,
  appendAuditEvent = async () => {}
} = {}) {
  if (typeof readState !== "function") throw new Error("readState is required");
  const audit = createAuditRecorder(appendAuditEvent);

  async function readRadarIngestJobs() {
    const state = await readState({});
    const jobs = Array.isArray(state?.jobs) ? state.jobs : [];
    await audit.record("radar.ingest_jobs.local_projection_read", {
      actor: "radar-ingest-admission",
      projection: "jobs",
      source: "local_state_snapshot",
      jobCount: jobs.length
    });
    return jobs;
  }

  return { readRadarIngestJobs };
}

module.exports = {
  createRadarIngestJobFallbackReader
};
