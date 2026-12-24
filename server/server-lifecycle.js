const { snapshotStateFromPostgres } = require("../storage/postgres/postgres-state-snapshot.js");
const { ENTRY_PUBLICATION_EFFECTS_JOB_TYPE } = require("../entry/entry-publication-effects-service.js");

const SERVER_RESUMABLE_JOB_TYPES = Object.freeze([
  ENTRY_PUBLICATION_EFFECTS_JOB_TYPE,
  "entry-regenerate",
  "wiki-lint-research",
  "meeting-prep",
  "meeting-sum"
]);
const SERVER_JOB_RECOVERY_STALE_MS = 24 * 60 * 60 * 1000;
const SERVER_JOB_RECOVERY_MODES = Object.freeze({
  legacy: SERVER_RESUMABLE_JOB_TYPES,
  "without-content": Object.freeze(["wiki-lint-research"]),
  "without-maintenance": Object.freeze(["entry-regenerate", "meeting-prep", "meeting-sum"]),
  "meeting-only": Object.freeze(["meeting-prep", "meeting-sum"]),
  disabled: Object.freeze([])
});

function resolveServerResumableJobTypes(mode = "legacy") {
  const normalized = String(mode || "legacy").trim();
  const types = SERVER_JOB_RECOVERY_MODES[normalized];
  if (!types) throw new Error(`Unsupported SERVER_PERSISTED_JOB_RECOVERY_MODE "${normalized}"`);
  return types;
}

async function startServerRuntime({
  stateStore,
  postgresWikiStore,
  appendAuditEvent,
  feishuLongConnectionService,
  batchIngestQueue,
  resumePersistedJobs,
  createPersistedJobRunner,
  jobLogger,
  contentRelationService,
  recommendationService,
  staleDraftArchivalService,
  draftReviewRetentionConfig = {},
  resumableJobTypes = SERVER_RESUMABLE_JOB_TYPES,
  maintenanceSchedulersEnabled = true,
  batchIngestQueueEnabled = true,
  fileSnapshotEnabled = false
} = {}) {
  await stateStore.ensureDataDir();
  await snapshotStateFromPostgres({
    stateStore,
    postgresWikiStore,
    appendAuditEvent,
    actor: "server",
    enabled: fileSnapshotEnabled
  });
  await feishuLongConnectionService.start();
  if (batchIngestQueueEnabled) await batchIngestQueue.start();
  const recovery = startPersistedJobRecoveryDrain({
    resumePersistedJobs,
    createPersistedJobRunner,
    jobLogger,
    jobTypes: resumableJobTypes
  });
  await recovery.initial;
  if (maintenanceSchedulersEnabled) {
    startContentRelationProjectionDrain({ contentRelationService, jobLogger });
    startRecommendationDrain({ recommendationService, jobLogger });
    const draftRetention = startDraftRetentionDrain({
      staleDraftArchivalService,
      config: draftReviewRetentionConfig,
      jobLogger
    });
    if (draftRetention?.initial) await draftRetention.initial;
  }
}

function startDraftRetentionDrain({
  staleDraftArchivalService,
  config = {},
  jobLogger,
  intervalMs = 60 * 60 * 1000,
  setIntervalImpl = setInterval
} = {}) {
  if (!staleDraftArchivalService?.archiveExpiredDrafts) return null;
  let running = false;
  const run = async () => {
    if (running) return { ok: true, skipped: true };
    running = true;
    try {
      const result = await staleDraftArchivalService.archiveExpiredDrafts(config);
      if (result?.ok && result.archived) jobLogger?.info?.(`archived stale drafts: ${result.archived}`);
      if (result?.ok === false) jobLogger?.error?.("failed to archive stale drafts", result.error || "unknown error");
      return result;
    } catch (error) {
      jobLogger?.error?.("failed to archive stale drafts", error?.stack || error?.message || error);
      return { ok: false, error: error?.message || String(error) };
    } finally {
      running = false;
    }
  };
  const initial = run();
  const timer = setIntervalImpl(run, intervalMs);
  timer?.unref?.();
  return { initial, run, timer };
}

function startRecommendationDrain({
  recommendationService,
  jobLogger,
  intervalMs = 10_000,
  reconciliationIntervalMs = 24 * 60 * 60 * 1000,
  now = () => Date.now(),
  setIntervalImpl = setInterval
} = {}) {
  if (!recommendationService?.runOnce
    || recommendationService.isWorkerEnabled?.() !== true) return null;
  let running = false;
  let lastReconciledAt = 0;
  const drain = async () => {
    if (running) return { ok: true, skipped: true };
    running = true;
    try {
      const current = Number(now()) || Date.now();
      if (recommendationService.isReconciliationEnabled?.() === true
        && current - lastReconciledAt >= reconciliationIntervalMs) {
        const reconciliation = await recommendationService.reconcile?.({ limit: 500 });
        lastReconciledAt = current;
        if (reconciliation?.ok && reconciliation.enqueued) {
          jobLogger?.info?.(`enqueued recommendations: ${reconciliation.enqueued}`);
        }
      }
      const result = await recommendationService.runOnce({ limit: 10 });
      if (result?.ok && result.completed) {
        jobLogger?.info?.(`completed recommendations: ${result.completed}`);
      }
      return result;
    } catch (error) {
      jobLogger?.error?.("failed to drain recommendation queue", error?.stack || error?.message || error);
      return { ok: false, error: error?.message || String(error) };
    } finally {
      running = false;
    }
  };
  const initial = drain();
  const timer = setIntervalImpl(drain, intervalMs);
  timer?.unref?.();
  return { drain, initial, timer };
}

function startPersistedJobRecoveryDrain({
  resumePersistedJobs,
  createPersistedJobRunner,
  jobLogger,
  jobTypes = SERVER_RESUMABLE_JOB_TYPES,
  intervalMs = 60 * 1000,
  setIntervalImpl = setInterval
} = {}) {
  if (Array.isArray(jobTypes) && jobTypes.length === 0) {
    const run = async () => ({ ok: true, skipped: true, disabled: true });
    return { initial: run(), run, timer: null };
  }
  let running = false;
  const run = async () => {
    if (running) return { ok: true, skipped: true };
    running = true;
    try {
      const result = await resumePersistedJobs(createPersistedJobRunner, {
        types: normalizeJobTypes(jobTypes),
        staleRunningMs: SERVER_JOB_RECOVERY_STALE_MS
      });
      if (result.resumed?.length) jobLogger?.info?.(`resumed persisted jobs: ${result.resumed.join(", ")}`);
      if (result.reconciled?.length) {
        jobLogger?.info?.(`reconciled completed persisted jobs: ${result.reconciled.join(", ")}`);
      }
      return result;
    } catch (error) {
      jobLogger?.error?.("failed to resume persisted jobs", error?.stack || error?.message || error);
      return { ok: false, error: error?.message || String(error) };
    } finally {
      running = false;
    }
  };
  const initial = run();
  const timer = setIntervalImpl(run, intervalMs);
  timer?.unref?.();
  return { initial, run, timer };
}

function normalizeJobTypes(values) {
  if (!Array.isArray(values) || !values.length) throw new Error("Persisted job recovery requires job types");
  const normalized = values.map((value) => String(value || "").trim());
  if (normalized.some((value) => !value)) throw new Error("Persisted recovery job type cannot be empty");
  if (new Set(normalized).size !== normalized.length) throw new Error("Persisted recovery job types must be unique");
  return normalized;
}

function startContentRelationProjectionDrain({
  contentRelationService,
  jobLogger,
  intervalMs = 5000,
  reconciliationIntervalMs = 24 * 60 * 60 * 1000,
  now = () => Date.now(),
  setIntervalImpl = setInterval
} = {}) {
  if (!contentRelationService?.runWorkerOnce
    || contentRelationService.isEnabled?.() === false
    || contentRelationService.isWorkerEnabled?.() !== true) return null;
  let lastReconciledAt = 0;
  const drain = async () => {
    try {
      const currentTime = Number(now()) || Date.now();
      if (contentRelationService.isReconciliationEnabled?.() === true
        && currentTime - lastReconciledAt >= Math.max(60_000, Number(reconciliationIntervalMs || 0))) {
        const reconciliation = await contentRelationService.reconcile?.({ limit: 500 });
        lastReconciledAt = currentTime;
        if (reconciliation?.ok && reconciliation.enqueued) {
          jobLogger?.info?.(`enqueued content relation projections: ${reconciliation.enqueued}`);
        }
      }
      const result = await contentRelationService.runWorkerOnce({ limit: 10 });
      if (result?.ok && result.completed) {
        jobLogger?.info?.(`completed content relation projections: ${result.completed}`);
      }
    } catch (error) {
      jobLogger?.error?.("failed to drain content relation projection queue", error?.stack || error?.message || error);
    }
  };
  drain();
  const timer = setIntervalImpl(drain, intervalMs);
  timer.unref?.();
  return timer;
}

function createStopApplication({
  serverLogger,
  markActiveJobsForResume,
  batchIngestQueue,
  feishuLongConnectionService
} = {}) {
  return async function stopApplication(signalName) {
    serverLogger.info(`${signalName} received; shutting down gracefully`);
    await markActiveJobsForResume(signalName);
    await batchIngestQueue.stop().catch(() => {});
    feishuLongConnectionService.stop?.();
  };
}

module.exports = {
  SERVER_RESUMABLE_JOB_TYPES,
  createStopApplication,
  resolveServerResumableJobTypes,
  startPersistedJobRecoveryDrain,
  startContentRelationProjectionDrain,
  startDraftRetentionDrain,
  startRecommendationDrain,
  startServerRuntime
};
