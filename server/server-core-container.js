const { createEventBus } = require("../shared/event-bus.js");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");
const { createStateStore } = require("../storage/state/state-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createMaterialArchive } = require("../ingest/material/material-archive.js");

function registerCoreContainerServices(container, {
  paths,
  runtimeRefs,
  audit,
  id,
  jobBackend = "",
  materialArchiveLimits
} = {}) {
  return container
    .registerValue("dataDir", paths.dataDir)
    .registerValue("stateFile", paths.stateFile)
    .registerValue("auditFile", paths.auditFile)
    .registerValue("materialsDir", paths.materialsDir)
    .register("eventBus", () => createEventBus({
      onError: async ({ eventName, error }) => audit.record("event_bus.listener_failed", {
        actor: "event-bus",
        eventName,
        reason: error?.message || String(error || "")
      })
    }))
    .register("sourceContentStore", ({ dataDir }) => createSourceContentStore({ dataDir }), ["dataDir"])
    .register("entryContentStore", ({ dataDir }) => createEntryContentStore({ dataDir }), ["dataDir"])
    .register("stateStore", ({ dataDir, stateFile, auditFile, sourceContentStore, entryContentStore }) => createStateStore({
      dataDir,
      stateFile,
      auditFile,
      id,
      sourceContentStore,
      entryContentStore,
      prepareStateWrite: createRadarReadonlyStateWriteGuard({
        isPostgresEnabled: () => Boolean(runtimeRefs.postgresWikiStore?.isEnabled?.())
      }),
      afterAudit: async (event) => runtimeRefs.postgresWikiStore?.recordAuditEvent?.(event)
    }), ["dataDir", "stateFile", "auditFile", "sourceContentStore", "entryContentStore"])
    .register("persistentJobStore", ({ stateStore }) => createPersistentJobStore({
      getPostgresWikiStore: () => runtimeRefs.postgresWikiStore,
      backend: jobBackend,
      readState: () => stateStore.readState(),
      writeState: (state) => stateStore.writeState(state)
    }), ["stateStore"])
    .register("materialArchive", ({ materialsDir }) => createMaterialArchive({
      rootDir: materialsDir,
      limits: materialArchiveLimits
    }), ["materialsDir"])
    .register("jobResultStore", ({ dataDir }) => createJobResultStore({ dataDir }), ["dataDir"])
    .register("jobManager", ({ stateStore, persistentJobStore, jobResultStore }) => createJobManager({
      id,
      appendAuditEvent: stateStore.appendAuditEvent,
      jobStore: persistentJobStore,
      readState: (...args) => persistentJobStore.readJobState(...args),
      writeState: (...args) => persistentJobStore.writeJobState(...args),
      jobResultStore
    }), ["stateStore", "persistentJobStore", "jobResultStore"]);
}

module.exports = {
  registerCoreContainerServices
};
