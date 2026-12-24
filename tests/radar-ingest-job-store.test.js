const assert = require("node:assert/strict");
const test = require("node:test");
const { createRadarIngestJobStore } = require("../radar-company/financing-auto-ingest-job-store.js");

test("radar ingest job store uses postgres job methods without full-state fallback", async () => {
  const calls = [];
  const postgresWikiStore = {
    isEnabled: () => true,
    readIngestJobSummaries: async (options) => {
      calls.push(["readIngestJobSummaries", options]);
      return [{ id: "job_1", type: "ingest-materials", status: "queued" }];
    },
    readJobs: async () => {
      calls.push(["readJobs"]);
      return [{ id: "job_2", type: "ingest-materials", status: "running" }];
    },
    findJob: async (jobId) => {
      calls.push(["findJob", jobId]);
      return { id: jobId, type: "ingest-materials", status: "succeeded" };
    },
    writeJobs: async (jobs) => {
      calls.push(["writeJobs", jobs.map((job) => job.id)]);
    },
    cancelJobsByIds: async (ids, options) => {
      calls.push(["cancelJobsByIds", ids, options]);
      return { ok: true, changed: ids.length };
    }
  };
  const stateStore = {
    readState: async () => {
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      throw new Error("full state should not be written");
    }
  };
  const store = createRadarIngestJobStore({ postgresWikiStore, stateStore });

  assert.equal((await store.readIngestJobSummaries({ limit: 5 })).length, 1);
  assert.equal((await store.readIngestJobs()).length, 1);
  assert.equal((await store.readIngestJob("job_3")).id, "job_3");
  assert.equal(store.writeIngestJobs, undefined, "whole-array mutation is not exposed");
  assert.deepEqual(await store.cancelIngestJobs(new Set(["job_5"]), "stop"), { ok: true, changed: 1 });

  assert.deepEqual(calls.map((call) => call[0]), [
    "readIngestJobSummaries",
    "readIngestJobSummaries",
    "findJob",
    "cancelJobsByIds"
  ]);
});

test("radar ingest job store keeps local jobs fallback behind adapter", async () => {
  const fileState = {
    jobs: [
      { id: "manual_1", type: "ingest-materials", status: "queued", payload: {} },
      { id: "job_financing_radar_1", type: "ingest-materials", status: "running", payload: { companyName: "测试公司" } }
    ]
  };
  const store = createRadarIngestJobStore({
    stateStore: {
      readState: async () => fileState,
      writeState: async (nextState) => {
        fileState.jobs = nextState.jobs;
      }
    }
  });

  assert.deepEqual((await store.readIngestJobSummaries({ manualOnly: true })).map((job) => job.id), ["manual_1"]);
  assert.deepEqual((await store.readActiveRadarIngestJobs()).map((job) => job.id), ["job_financing_radar_1"]);
  const snapshot = await store.readIngestJob("manual_1");
  snapshot.status = "cancelled";
  assert.equal(fileState.jobs[0].status, "queued", "reading a snapshot does not expose mutable storage state");

  const result = await store.cancelIngestJobs(new Set(["manual_1"]), "cancelled by test");
  assert.equal(result.code, "RADAR_ATOMIC_CANCELLATION_UNAVAILABLE");
  assert.equal(fileState.jobs[0].status, "queued");
});

test("local radar cancellation rejects before reading a stale snapshot and preserves all records", async () => {
  const jobs = [
    { id: "queued", status: "queued", checkpoint: { draftId: "keep" } },
    { id: "claimed", status: "running", leaseId: "worker" },
    { id: "done", status: "completed", result: { entryId: "published" } }
  ];
  const store = createRadarIngestJobStore({ localJobStateStore: {
    readJobs: async () => assert.fail("unsupported cancellation must not read a snapshot"),
    writeJobs: async () => assert.fail("unsupported cancellation must not write")
  } });
  const result = await store.cancelIngestJobs(new Set(["queued", "claimed", "done", "missing"]), "expired", { expectedStatuses: ["queued"] });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RADAR_ATOMIC_CANCELLATION_UNAVAILABLE");
  assert.deepEqual(result.cancelledIds, []);
  assert.equal(jobs[0].status, "queued");
  assert.equal(jobs[0].checkpoint.draftId, "keep");
  assert.equal(jobs[1].status, "running");
  assert.equal(jobs[2].result.entryId, "published");
});

test("unavailable PostgreSQL cancellation never falls back to local mutations", async () => {
  const store = createRadarIngestJobStore({ postgresWikiStore: { isEnabled: () => true }, localJobStateStore: {
    readJobs: () => assert.fail("no local fallback"), writeJobs: () => assert.fail("no local mutation")
  } });
  assert.equal((await store.cancelIngestJobs(["queued"], "stop")).code, "RADAR_ATOMIC_CANCELLATION_UNAVAILABLE");
});

test("local job read failures cannot masquerade as an empty queue", async () => {
  const store = createRadarIngestJobStore({ stateStore: { readState: async () => { throw new Error("read unavailable"); } } });
  await assert.rejects(store.readIngestJobSummaries(), /read unavailable/);
});

test("Postgres job capability gaps cannot look like missing jobs through a local or limited-list fallback", async () => {
  const forbidden = () => assert.fail("cannot read a fallback");
  const postgresWikiStore = { isEnabled: () => true, readJobs: forbidden };
  const store = createRadarIngestJobStore({ postgresWikiStore, localJobStateStore: { readJobs: forbidden } });
  for (const method of ["readIngestJobs", "readIngestJobSummaries"]) {
    await assert.rejects(store[method](), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability: "readIngestJobSummaries" });
  }
  postgresWikiStore.readIngestJobSummaries = forbidden;
  await assert.rejects(store.readIngestJob("beyond-summary-limit"), {
    code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability: "findJob"
  });
});
