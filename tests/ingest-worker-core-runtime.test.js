"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createIngestWorkerCoreRuntime } = require("../scripts/ingest-worker-core-runtime.js");

test("ingest worker core runtime wires only queue and persistence dependencies", async () => {
  const calls = [];
  let stateOptions;
  const stateStore = {
    appendAuditEvent: async () => {},
    ensureDataDir: async () => calls.push("ensureDataDir"),
    readState: async () => ({ jobs: [] }),
    writeState: async () => ({ jobs: [] })
  };
  const postgresWikiStore = { isEnabled: () => true };
  const identityProjectionStorage = { kind: "identity-projection" };
  const contentRelationRepository = { kind: "content-relation" };
  const inboxStore = { kind: "inbox" };
  const outboxStore = { kind: "outbox" };
  const recommendationRepository = { kind: "recommendation" };
  const researchGraphPort = { kind: "research-graph" };
  const persistentJobStore = {
    readJobState: async () => ({ jobs: [] }),
    writeJobState: async () => ({ jobs: [] })
  };
  const lifecycle = { activeCount: () => 0 };
  const runtime = await createIngestWorkerCoreRuntime({
    dataDir: "/virtual/data",
    stateFile: "/virtual/data/state.json",
    auditFile: "/virtual/data/audit.jsonl",
    factories: {
      createSourceContentStore: () => ({ kind: "source" }),
      createEntryContentStore: () => ({ kind: "entry" }),
      createStateStore: (options) => {
        stateOptions = options;
        calls.push(["state", options.sourceContentStore.kind, options.entryContentStore.kind]);
        return stateStore;
      },
      createPostgresRuntimeStorage: ({ appendAuditEvent }) => {
        assert.equal(appendAuditEvent, stateStore.appendAuditEvent);
        return {
          contentRelationRepository,
          dataAccess: postgresWikiStore,
          identityProjectionStorage,
          inboxStore,
          outboxStore,
          recommendationRepository,
          researchGraphPort
        };
      },
      createJobResultStore: () => ({ kind: "results" }),
      createPersistentJobStore: ({ getPostgresWikiStore, backend }) => {
        assert.equal(getPostgresWikiStore(), postgresWikiStore);
        assert.equal(backend, "postgres");
        return persistentJobStore;
      },
      createIngestJobLifecycleService: ({ jobStore, jobResultStore }) => {
        assert.equal(jobStore, persistentJobStore);
        assert.equal(jobResultStore.kind, "results");
        return lifecycle;
      }
    }
  });

  assert.equal(stateOptions.afterWrite, undefined);
  await assert.rejects(stateOptions.prepareStateWrite({}, {}), { code: "POSTGRES_FILE_BUSINESS_WRITE_DISABLED" });
  assert.deepEqual(calls, [["state", "source", "entry"], "ensureDataDir"]);
  assert.equal(runtime.lifecycle, lifecycle);
  assert.equal(runtime.contentRelationRepository, contentRelationRepository);
  assert.equal(runtime.identityProjectionStorage, identityProjectionStorage);
  assert.equal(runtime.inboxStore, inboxStore);
  assert.equal(runtime.outboxStore, outboxStore);
  assert.equal(runtime.recommendationRepository, recommendationRepository);
  assert.equal(runtime.researchGraphPort, researchGraphPort);
  assert.equal(runtime.persistentJobStore, persistentJobStore);
  assert.equal(runtime.postgresWikiStore, postgresWikiStore);
});
