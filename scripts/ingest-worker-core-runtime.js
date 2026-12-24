"use strict";

const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createIngestJobLifecycleService } = require("../ingest/job-lifecycle-service.js");
const { nowIso } = require("../shared/date-utils.js");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const {
  createPostgresContentWorkerRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const { createStateStore } = require("../storage/state/state-store.js");
const { defaultId } = require("./ingest-worker-runtime-utils.js");

async function createIngestWorkerCoreRuntime({
  dataDir,
  stateFile,
  auditFile,
  id = defaultId,
  now = nowIso,
  factories = {}
} = {}) {
  const createSourceStore = factories.createSourceContentStore || createSourceContentStore;
  const createEntryStore = factories.createEntryContentStore || createEntryContentStore;
  const createState = factories.createStateStore || createStateStore;
  const createPostgresStorage = factories.createPostgresRuntimeStorage
    || factories.createPostgresContentWorkerRuntimeStorage
    || (factories.createPostgresWikiStore
      ? (options) => ({ dataAccess: factories.createPostgresWikiStore(options) })
      : createPostgresContentWorkerRuntimeStorage);
  const createResultStore = factories.createJobResultStore || createJobResultStore;
  const createJobStore = factories.createPersistentJobStore || createPersistentJobStore;
  const createLifecycle = factories.createIngestJobLifecycleService || createIngestJobLifecycleService;

  let postgresWikiStore = null;
  const sourceContentStore = createSourceStore({ dataDir });
  const entryContentStore = createEntryStore({ dataDir });
  const stateStore = createState({
    dataDir,
    stateFile,
    auditFile,
    id,
    sourceContentStore,
    entryContentStore,
    prepareStateWrite: createRadarReadonlyStateWriteGuard({
      isPostgresEnabled: () => Boolean(postgresWikiStore?.isEnabled?.())
    }),
    afterAudit: async (event) => postgresWikiStore?.recordAuditEvent?.(event)
  });
  await stateStore.ensureDataDir();
  const appendAuditEvent = stateStore.appendAuditEvent;
  const jobResultStore = createResultStore({ dataDir });
  const postgresStorage = createPostgresStorage({ appendAuditEvent, entryContentStore });
  postgresWikiStore = postgresStorage.dataAccess;
  const persistentJobStore = createJobStore({
    getPostgresWikiStore: () => postgresWikiStore,
    backend: postgresWikiStore.isEnabled?.() ? "postgres" : "state",
    readState: () => stateStore.readState(),
    writeState: (state) => stateStore.writeState(state)
  });
  const lifecycle = createLifecycle({
    id,
    appendAuditEvent,
    batchIngestQueueStore: postgresStorage.batchIngestQueueStore || null,
    contentRelationRepository: postgresStorage.contentRelationRepository || null,
    jobStore: persistentJobStore,
    readState: persistentJobStore.readJobState,
    writeState: persistentJobStore.writeJobState,
    jobResultStore
  });

  return {
    appendAuditEvent,
    contentRelationRepository: postgresStorage.contentRelationRepository || null,
    entryContentStore,
    id,
    identityProjectionStorage: postgresStorage.identityProjectionStorage || null,
    inboxStore: postgresStorage.inboxStore || null,
    jobResultStore,
    lifecycle,
    now,
    outboxStore: postgresStorage.outboxStore || null,
    persistentJobStore,
    postgresWikiStore,
    paperReconciliationStore: postgresStorage.paperReconciliationStore || null,
    recommendationRepository: postgresStorage.recommendationRepository || null,
    researchGraphPort: postgresStorage.researchGraphPort || null,
    sourceContentStore,
    stateStore,
    webPageCorpusStore: postgresStorage.webPageCorpusStore || null
  };
}

module.exports = { createIngestWorkerCoreRuntime };
