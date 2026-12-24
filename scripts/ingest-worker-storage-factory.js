"use strict";

const {
  createPostgresContentWorkerRuntimeStorage,
  createPostgresMaintenanceRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");

const STORAGE_FACTORIES = Object.freeze({
  "content-worker": createPostgresContentWorkerRuntimeStorage,
  "knowledge-maintenance-worker": createPostgresMaintenanceRuntimeStorage
});

function resolveIngestWorkerStorageFactory(selection = {}, factories = STORAGE_FACTORIES) {
  const mode = String(selection.mode || "").trim();
  if (mode === "legacy") return factories["content-worker"];
  const factory = factories[mode];
  if (typeof factory !== "function") {
    const error = new Error(`No runtime storage factory registered for ${mode || "unknown"}`);
    error.code = "RUNTIME_STORAGE_FACTORY_MISSING";
    throw error;
  }
  return factory;
}

module.exports = {
  resolveIngestWorkerStorageFactory
};
