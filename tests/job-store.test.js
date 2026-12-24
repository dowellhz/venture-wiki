const test = require("node:test");
const assert = require("node:assert/strict");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");

test("persistent job store falls back to state jobs when postgres is disabled", async () => {
  let state = { entries: [], jobs: [{ id: "job_1", status: "queued" }] };
  const store = createPersistentJobStore({
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    }
  });

  assert.deepEqual(await store.readJobs(), [{ id: "job_1", status: "queued" }]);

  await store.upsertJob({ id: "job_2", status: "running" });

  assert.equal(state.entries.length, 0);
  assert.equal(state.jobs[0].id, "job_2");
  assert.equal((await store.findJob("job_1")).status, "queued");
});

test("local job claim and requeue enforce expected type and payload identity", async () => {
  let state = { jobs: [{ id: "job_identity", type: "ingest-materials", status: "queued", version: 3,
    payload: { source: "original" } }] };
  const store = createPersistentJobStore({
    readState: async () => structuredClone(state),
    writeState: async next => { state = structuredClone(next); return state; }
  });
  const claim = { expectedVersion: 3, leaseId: "owner", leaseDurationMs: 60000 };
  assert.equal(await store.claimJob("job_identity", { ...claim,
    expectedType: "wiki-lint-remediation", expectedPayload: state.jobs[0].payload }), null);
  assert.equal(await store.claimJob("job_identity", { ...claim,
    expectedType: "ingest-materials", expectedPayload: { source: "changed" } }), null);
  assert.equal(state.jobs[0].status, "queued");
  const claimed = await store.claimJob("job_identity", { ...claim,
    expectedType: "ingest-materials", expectedPayload: { source: "original" } });
  assert.equal(claimed.status, "running");
  assert.equal(await store.requeueJob("job_identity", { expectedVersion: 4,
    expectedType: "wiki-lint-remediation", expectedPayload: claimed.payload }), null);
  assert.equal(await store.requeueJob("job_identity", { expectedVersion: 4,
    expectedType: "ingest-materials", expectedPayload: { source: "changed" } }), null);
  const queued = await store.requeueJob("job_identity", { expectedVersion: 4,
    expectedType: "ingest-materials", expectedPayload: claimed.payload });
  assert.equal(queued.status, "queued");
});

test("persistent job store prefers postgres job table when available", async () => {
  let fileRead = false;
  let postgresJobs = [{ id: "job_pg", status: "queued" }];
  const store = createPersistentJobStore({
    readState: async () => {
      fileRead = true;
      return { jobs: [{ id: "job_file" }] };
    },
    writeState: async () => {
      throw new Error("file state should not be written");
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readJobs: async () => postgresJobs,
      writeJobs: async (jobs) => {
        postgresJobs = jobs;
      },
      findJob: async (jobId) => postgresJobs.find((job) => job.id === jobId) || null,
      upsertJob: async (record) => {
        const index = postgresJobs.findIndex((job) => job.id === record.id);
        if (index >= 0) postgresJobs[index] = { ...postgresJobs[index], ...record };
        else postgresJobs.unshift(record);
        return record;
      }
    }
  });

  assert.deepEqual(await store.readJobState(), { jobs: [{ id: "job_pg", status: "queued" }] });

  await store.writeJobs([{ id: "job_next", status: "completed" }]);

  assert.equal(fileRead, false);
  assert.deepEqual(postgresJobs, [{ id: "job_next", status: "completed" }]);
});

test("persistent job store delegates runnable jobs to postgres lightweight reader", async () => {
  let fileRead = false;
  const calls = [];
  const store = createPersistentJobStore({
    readState: async () => {
      fileRead = true;
      return { jobs: [{ id: "job_file" }] };
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readJobs: async () => {
        throw new Error("full readJobs should not be used for runnable jobs");
      },
      readRunnableJobs: async (options) => {
        calls.push(options);
        return [{ id: "job_pg_runnable", status: "queued" }];
      }
    }
  });

  assert.deepEqual(await store.readRunnableJobs({ types: ["ingest-materials"] }), [{ id: "job_pg_runnable", status: "queued" }]);
  assert.equal(fileRead, false);
  assert.deepEqual(calls, [{ types: ["ingest-materials"] }]);
});

test("persistent job store reads runnable jobs from file state when postgres is disabled", async () => {
  const store = createPersistentJobStore({
    readState: async () => ({ jobs: [{ id: "job_file", status: "queued" }] })
  });

  assert.deepEqual(await store.readRunnableJobs(), [{ id: "job_file", status: "queued" }]);
});

test("persistent job store delegates cleanup to postgres when available", async () => {
  let fileRead = false;
  const calls = [];
  const store = createPersistentJobStore({
    readState: async () => {
      fileRead = true;
      return { jobs: [{ id: "job_file" }] };
    },
    postgresWikiStore: {
      isEnabled: () => true,
      cleanupJobs: async (options) => {
        calls.push(options);
        return { ok: true, removedJobs: 1, staleJobs: 0, resultRefs: [] };
      }
    }
  });

  assert.deepEqual(await store.cleanupJobs({ maxCompleted: 10 }), { ok: true, removedJobs: 1, staleJobs: 0, resultRefs: [] });
  assert.equal(fileRead, false);
  assert.deepEqual(calls, [{ maxCompleted: 10 }]);
});

test("persistent job store never falls back to file claims when postgres is enabled", async () => {
  let fileReads = 0;
  const store = createPersistentJobStore({
    readState: async () => {
      fileReads += 1;
      return { jobs: [{ id: "job_file", status: "queued", version: 0 }] };
    },
    writeState: async () => {
      throw new Error("file state should not be written in postgres mode");
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readRunnableJobs: async () => [{ id: "job_pg", status: "queued", version: 0 }]
    }
  });

  await assert.rejects(
    store.claimJob("job_pg", { expectedVersion: 0, leaseId: "lease_pg" }),
    /JOB_STORE_CAPABILITY_MISSING.*claimJob/
  );
  assert.equal(fileReads, 0);
});

test("explicit postgres backend fails closed before the store is attached", async () => {
  const store = createPersistentJobStore({
    backend: "postgres",
    getPostgresWikiStore: () => null,
    readState: async () => ({ jobs: [{ id: "job_file" }] })
  });

  await assert.rejects(store.readJobs(), /JOB_STORE_CAPABILITY_MISSING.*readJobs/);
  assert.equal(store.getBackend(), "postgres");
});

test("persistent job store resolves postgres lazily after bootstrapping", async () => {
  let postgresWikiStore = null;
  let postgresJobs = [{ id: "job_late", status: "queued" }];
  const store = createPersistentJobStore({
    getPostgresWikiStore: () => postgresWikiStore,
    readState: async () => ({ jobs: [{ id: "job_file" }] }),
    writeState: async () => {
      throw new Error("file state should not be written after postgres is ready");
    }
  });

  postgresWikiStore = {
    isEnabled: () => true,
    readJobs: async () => postgresJobs,
    writeJobs: async (jobs) => {
      postgresJobs = jobs;
    }
  };

  assert.deepEqual(await store.readJobs(), [{ id: "job_late", status: "queued" }]);

  await store.writeJobState({ jobs: [{ id: "job_late_done", status: "completed" }] });

  assert.deepEqual(postgresJobs, [{ id: "job_late_done", status: "completed" }]);
});
