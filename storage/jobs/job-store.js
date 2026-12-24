const { filterJobSummaries } = require("./job-summary-filter.js");
const { transitionJobRecord } = require("./job-state-machine.js");
const { requireJobStoreCapability } = require("./job-store-contract.js");
const { isDeepStrictEqual } = require("node:util");

function createStateJobStore({ readState = null, writeState = null, maxJobs = 200 } = {}) {
  async function readJobs() {
    if (typeof readState !== "function") return [];
    const state = await readState().catch(() => null);
    return Array.isArray(state?.jobs) ? state.jobs : [];
  }

  async function writeJobs(jobs = []) {
    if (typeof readState !== "function" || typeof writeState !== "function") return { jobs: [] };
    const state = await readState();
    const nextJobs = Array.isArray(jobs) ? jobs.slice(0, maxJobs) : [];
    state.jobs = nextJobs;
    await writeState(state);
    return { jobs: nextJobs };
  }

  async function findJob(jobId) {
    const id = String(jobId || "").trim();
    if (!id) return null;
    return (await readJobs()).find((job) => job?.id === id) || null;
  }

  async function upsertJob(record, options = {}) {
    if (!record?.id) return null;
    record = normalizeQueuedJobLease(record);
    const jobs = await readJobs();
    const index = jobs.findIndex((job) => job?.id === record.id);
    if (index >= 0) {
      if (record.version !== undefined && Number(record.version) !== Number(jobs[index].version || 0)) {
        return { ...jobs[index], conflict: true };
      }
      const transitioned = transitionJobRecord(jobs[index], record, {
        allowFailedRetry: options.allowFailedRetry === true
      });
      if (!transitioned.ok) return { ...jobs[index], transitionRejected: true };
      jobs[index] = { ...transitioned.getValue(), version: Number(jobs[index].version || 0) + 1 };
    } else {
      jobs.unshift({ ...record, version: Number(record.version || 0) });
    }
    await writeJobs(jobs);
    return index >= 0 ? jobs[index] : jobs[0];
  }

  async function finalizeJob(record) {
    if (!record?.id) return null;
    const jobs = await readJobs();
    const index = jobs.findIndex((job) => job?.id === record.id);
    if (index < 0) return upsertJob({ ...record, version: 0 });
    const current = jobs[index];
    if (record.leaseId && current.leaseId && record.leaseId !== current.leaseId) return { ...current, conflict: true };
    const transitioned = transitionJobRecord(current, record);
    if (!transitioned.ok) return { ...current, transitionRejected: true };
    jobs[index] = { ...transitioned.getValue(), version: Number(current.version || 0) + 1 };
    await writeJobs(jobs);
    return jobs[index];
  }

  async function claimJob(jobId, options = {}) {
    const jobs = await readJobs();
    const index = jobs.findIndex((job) => job?.id === jobId);
    if (index < 0) return null;
    const current = jobs[index];
    if (!matchesExpectedJobIdentity(current, options)) return null;
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const leaseExpiryMs = Date.parse(current.leaseExpiresAt || "");
    const leaseAvailable = current.status === "queued"
      || !current.leaseId
      || !Number.isFinite(leaseExpiryMs)
      || leaseExpiryMs <= nowMs
      || Boolean(current.shutdownAt)
      || current.leaseId === options.leaseId;
    if (!leaseAvailable) return null;
    const transitioned = transitionJobRecord(current, {
      status: "running",
      leaseId: String(options.leaseId || ""),
      leaseExpiresAt: new Date(nowMs + Number(options.leaseDurationMs || 15 * 60 * 1000)).toISOString(),
      heartbeatAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString()
    });
    if (!transitioned.ok) return null;
    jobs[index] = { ...transitioned.getValue(), version: Number(current.version || 0) + 1 };
    await writeJobs(jobs);
    return jobs[index];
  }

  async function requeueJob(jobId, options = {}) {
    const jobs = await readJobs();
    const index = jobs.findIndex((job) => job?.id === jobId);
    if (index < 0) return null;
    const current = jobs[index];
    if (!matchesExpectedJobIdentity(current, options)) return null;
    const updatedAt = options.updatedAt || new Date().toISOString();
    const progress = {
      ...(current.progress || {}),
      stage: "queued",
      status: "queued",
      message: "任务已回到后台队列，等待 worker 执行。",
      updatedAt
    };
    const transitioned = transitionJobRecord(current, {
      status: "queued",
      leaseId: "",
      leaseExpiresAt: "",
      shutdownAt: options.shutdownAt || current.shutdownAt || new Date().toISOString(),
      shutdownReason: options.shutdownReason || "deferred-by-priority",
      updatedAt,
      progress,
      progressEvents: [...(current.progressEvents || []), progress].slice(-20)
    }, { allowRequeue: true });
    if (!transitioned.ok) return null;
    jobs[index] = { ...transitioned.getValue(), version: Number(current.version || 0) + 1 };
    await writeJobs(jobs);
    return jobs[index];
  }

  return {
    readJobs,
    writeJobs,
    findJob,
    upsertJob,
    finalizeJob,
    claimJob,
    requeueJob
  };
}

function createPersistentJobStore({
  postgresWikiStore = null,
  getPostgresWikiStore = null,
  backend = "",
  readState = null,
  writeState = null,
  maxJobs = 200
} = {}) {
  const fileJobStore = createStateJobStore({ readState, writeState, maxJobs });

  function currentPostgresWikiStore() {
    return typeof getPostgresWikiStore === "function" ? getPostgresWikiStore() : postgresWikiStore;
  }

  function backendName() {
    if (backend === "postgres" || backend === "state") return backend;
    return currentPostgresWikiStore()?.isEnabled?.() ? "postgres" : "state";
  }

  function backendStore(method) {
    if (backendName() !== "postgres") return fileJobStore;
    const store = currentPostgresWikiStore();
    requireJobStoreCapability(store, method, { backend: "postgres" });
    return store;
  }

  async function readJobState() {
    const store = backendStore("readJobs");
    if (backendName() === "postgres") {
      const jobs = await store.readJobs();
      return { jobs: Array.isArray(jobs) ? jobs : [] };
    }
    return { jobs: await fileJobStore.readJobs() };
  }

  async function writeJobState(state = {}) {
    const jobs = Array.isArray(state?.jobs) ? state.jobs.slice(0, maxJobs) : [];
    const store = backendStore("writeJobs");
    if (backendName() === "postgres") {
      await store.writeJobs(jobs);
      return { jobs };
    }
    return fileJobStore.writeJobs(jobs);
  }

  async function readJobs() {
    return (await readJobState()).jobs || [];
  }

  async function readRunnableJobs(options = {}) {
    const store = backendStore("readRunnableJobs");
    if (backendName() === "postgres") {
      return store.readRunnableJobs(options);
    }
    return filterJobSummaries(await fileJobStore.readJobs(), options);
  }

  async function readJobSummaries(options = {}) {
    const store = backendStore("readJobSummaries");
    if (backendName() === "postgres") {
      return store.readJobSummaries(options);
    }
    return filterJobSummaries(await fileJobStore.readJobs(), options);
  }

  async function cleanupJobs(options = {}) {
    const store = backendStore("cleanupJobs");
    if (backendName() === "postgres") {
      return store.cleanupJobs(options);
    }
    return null;
  }

  async function writeJobs(jobs = []) {
    return writeJobState({ jobs });
  }

  async function findJob(jobId) {
    const store = backendStore("findJob");
    if (backendName() === "postgres") {
      return store.findJob(jobId);
    }
    return fileJobStore.findJob(jobId);
  }

  async function upsertJob(record, options = {}) {
    record = normalizeQueuedJobLease(record);
    const store = backendStore("upsertJob");
    if (backendName() === "postgres") {
      return store.upsertJob(record, options);
    }
    return fileJobStore.upsertJob(record, options);
  }

  async function finalizeJob(record) {
    const store = backendStore("finalizeJob");
    if (backendName() === "postgres") {
      return store.finalizeJob(record);
    }
    return fileJobStore.finalizeJob(record);
  }

  async function claimJob(jobId, options = {}) {
    return backendStore("claimJob").claimJob(jobId, options);
  }

  async function requeueJob(jobId, options = {}) {
    return backendStore("requeueJob").requeueJob(jobId, options);
  }

  return {
    readJobState,
    writeJobState,
    readJobs,
    readJobSummaries,
    readRunnableJobs,
    cleanupJobs,
    writeJobs,
    findJob,
    upsertJob,
    finalizeJob,
    claimJob,
    requeueJob,
    getBackend: backendName
  };
}

function matchesExpectedJobIdentity(current, options = {}) {
  if (options.expectedVersion !== undefined
    && Number(options.expectedVersion) !== Number(current.version || 0)) return false;
  if (String(options.expectedType || "").trim()
    && String(current.type || "") !== String(options.expectedType).trim()) return false;
  return !Object.hasOwn(options, "expectedPayload")
    || isDeepStrictEqual(current.payload, options.expectedPayload);
}

function normalizeQueuedJobLease(record = {}) {
  if (record.status !== "queued") return record;
  return { ...record, leaseId: "", leaseExpiresAt: "" };
}

module.exports = { createStateJobStore, createPersistentJobStore, normalizeQueuedJobLease };
