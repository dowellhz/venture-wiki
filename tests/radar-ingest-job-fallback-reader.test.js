const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRadarIngestJobFallbackReader
} = require("../storage/local/radar-ingest-job-fallback-reader.js");

test("radar ingest fallback reader exposes and audits only the local jobs projection", async () => {
  const auditEvents = [];
  const reader = createRadarIngestJobFallbackReader({
    readState: async () => ({
      entries: [{ id: "entry_1" }],
      jobs: [{ id: "job_1", status: "running" }]
    }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
  });

  assert.deepEqual(await reader.readRadarIngestJobs(), [{ id: "job_1", status: "running" }]);
  assert.equal(auditEvents[0].type, "radar.ingest_jobs.local_projection_read");
  assert.equal(auditEvents[0].detail.actor, "radar-ingest-admission");
  assert.equal(auditEvents[0].detail.projection, "jobs");
  assert.equal(auditEvents[0].detail.source, "local_state_snapshot");
  assert.equal(auditEvents[0].detail.jobCount, 1);
});
