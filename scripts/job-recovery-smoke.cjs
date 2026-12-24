#!/usr/bin/env node

const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp } = require("node:fs/promises");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");

(async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-recovery-"));
  const jobResultStore = createJobResultStore({ dataDir });
  let state = {
    jobs: [{
      id: "job_recovery_smoke",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业", entryName: "恢复演练" },
      checkpoint: { openDeepResearch: { threadId: "thread_smoke" } },
      shutdownAt: "2026-06-24T00:00:00.000Z"
    }]
  };
  const manager = createJobManager({
    id: () => "job_smoke",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    },
    jobResultStore,
    jobResultInlineMaxBytes: 64
  });

  const resumed = await manager.resumePersistedJobs((job) => async (context) => {
    assert.equal(job.payload.entryName, "恢复演练");
    assert.equal(context.checkpointData.openDeepResearch.threadId, "thread_smoke");
    context.reportProgress({ stage: "smoke", message: "恢复演练完成" });
    return { ok: true, state: { entries: [], sources: [], drafts: [] } };
  }, { types: ["ingest-materials"] });

  assert.deepEqual(resumed.resumed, ["job_recovery_smoke"]);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const status = await manager.getJobStatus({ jobId: "job_recovery_smoke" });
  assert.equal(status.status, "completed");
  assert.equal(status.result.ok, true);
  const cleanup = await manager.cleanupPersistedJobs({ maxAgeMs: 1, maxCompleted: 0 });
  assert.equal(cleanup.ok, true);
  writeStdout(JSON.stringify({ ok: true, resumed: resumed.resumed, cleanup }, null, 2));
})().catch((error) => {
  writeStderr(error?.stack || error?.message || error);
  process.exit(1);
});
