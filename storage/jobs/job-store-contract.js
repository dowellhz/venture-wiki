"use strict";

const JOB_STORE_CAPABILITIES = Object.freeze([
  "readJobs",
  "readJobSummaries",
  "readRunnableJobs",
  "readIngestJobSummaries",
  "cancelJobsByIds",
  "cleanupJobs",
  "writeJobs",
  "findJob",
  "upsertJob",
  "finalizeJob",
  "claimJob",
  "requeueJob"
]);

function assertJobStoreCapabilities(store, { backend = "job-store", capabilities = JOB_STORE_CAPABILITIES } = {}) {
  const missing = capabilities.filter((method) => typeof store?.[method] !== "function");
  if (!missing.length) return store;
  throw createJobStoreCapabilityError(backend, missing);
}

function createJobStoreDelegates(store, options = {}) {
  assertJobStoreCapabilities(store, options);
  return Object.fromEntries(JOB_STORE_CAPABILITIES.map((method) => [method, store[method]]));
}

function requireJobStoreCapability(store, method, { backend = "job-store" } = {}) {
  if (typeof store?.[method] === "function") return store[method];
  throw createJobStoreCapabilityError(backend, [method]);
}

function createJobStoreCapabilityError(backend, missing) {
  const methods = (missing || []).join(",");
  const error = new Error(`JOB_STORE_CAPABILITY_MISSING backend=${backend} methods=${methods}`);
  error.code = "JOB_STORE_CAPABILITY_MISSING";
  error.backend = backend;
  error.missingCapabilities = (missing || []).slice();
  return error;
}

module.exports = {
  JOB_STORE_CAPABILITIES,
  assertJobStoreCapabilities,
  createJobStoreDelegates,
  requireJobStoreCapability
};
