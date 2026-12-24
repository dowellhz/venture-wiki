"use strict";

const { buildManualEvidenceStatus } = require("./manual-evidence-status.js");
const { findRadarCompanyEntry, reconcileFinancingRadarState } = require("./state.js");
const { DEFAULT_NOTIFY_CLAIM_TTL_MS } = require("./feishu-notify-dedupe.js");
const { buildFinancingRadarHealth } = require("./financing-radar-health-service.js");

function createRadarStatusGetter({
  annotateAutoIngestBlocks,
  annotateAutoIngestQueue,
  buildMetrics,
  getEditableRuntimeConfig,
  getProcesses,
  getRuntimeCrawlerConfig,
  getSchedule,
  jobDisplayService,
  readStatusState,
  postgresWikiStore
}) {
  return async function getStatus(options = {}) {
    const candidateLimit = normalizeLimit(options.candidateLimit ?? options.limit, 80, 500);
    const runLimit = normalizeLimit(options.runLimit, 20, 100);
    let state = await readStatusState({ candidateLimit, runLimit });
    const hasPrecomputedStatus = state?.financingRadarStatusPrecomputed === true;
    const reconciled = hasPrecomputedStatus ? { changed: false, state, candidates: [] } : reconcileFinancingRadarState(state);
    if (!hasPrecomputedStatus && reconciled.changed) state = reconciled.state;
    const runtime = getEditableRuntimeConfig(getRuntimeCrawlerConfig());
    const radar = state.financingRadar || {};
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const config = runtime.financingRadar || {};
    const candidates = annotateAutoIngestBlocks(selectStatusCandidates(radar, entries, hasPrecomputedStatus), entries, config);
    const runs = Array.isArray(radar.runs) ? radar.runs : [];
    const latestRun = state.latestRun || runs[0] || null;
    const processes = getProcesses();
    const page = state.financingRadarPage || {};
    const candidateTotal = Number(page.candidates?.total ?? candidates.length);
    const runTotal = Number(page.runs?.total ?? runs.length);
    const visibleCandidates = hasPrecomputedStatus ? candidates : candidates.slice(0, candidateLimit);
    const [hydratedCandidates, ingestJobs, recoveries, notifications, lateArtifacts] = await Promise.all([
      jobDisplayService.hydrateCandidateJobs(visibleCandidates),
      jobDisplayService.listRadarIngestJobs({ limit: 12 }),
      postgresWikiStore?.isEnabled?.() && postgresWikiStore.readRadarRecoveryStatus
        ? postgresWikiStore.readRadarRecoveryStatus({ limit: 20 })
        : { available: false, records: [], counts: [] },
      postgresWikiStore?.isEnabled?.() && postgresWikiStore.readFinancingRadarNotificationStatus
        ? postgresWikiStore.readFinancingRadarNotificationStatus({ limit: 20, staleAfterMs: DEFAULT_NOTIFY_CLAIM_TTL_MS })
        : { available: false },
      postgresWikiStore?.isEnabled?.() && postgresWikiStore.readLateRadarModelArtifacts
        ? postgresWikiStore.readLateRadarModelArtifacts({ limit: 20 })
        : { ok: false, available: false, items: [] }
    ]);
    const queueCandidates = annotateAutoIngestQueue(hydratedCandidates, { config, ingestJobs })
      .map(candidate => ({ ...candidate, manualEvidenceExecution: buildManualEvidenceStatus(candidate, { enabled: config.enabled }) }));
    const metrics = state.financingRadarMetrics || buildMetrics(candidates);
    return buildStatusResponse({
      recoveries, notifications, lateArtifacts,
      candidateLimit,
      candidateTotal,
      config,
      hasPrecomputedStatus,
      hydratedCandidates: queueCandidates,
      ingestJobs,
      latestRun,
      health: buildFinancingRadarHealth(metrics, latestRun, config),
      metrics,
      processes,
      radar,
      runLimit,
      runs,
      runTotal,
      getSchedule
    });
  };
}

function selectStatusCandidates(radar = {}, entries = [], hasPrecomputedStatus = false) {
  const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
  if (hasPrecomputedStatus) return candidates;
  return candidates.filter((candidate) => !findRadarCompanyEntry(candidate.companyName, entries));
}

function buildStatusResponse({
  recoveries, notifications, lateArtifacts,
  candidateLimit,
  candidateTotal,
  config,
  hasPrecomputedStatus,
  health,
  hydratedCandidates,
  ingestJobs,
  latestRun,
  metrics,
  processes,
  radar,
  runLimit,
  runs,
  runTotal,
  getSchedule
}) {
  return {
    ok: true,
    recoveries, notifications, lateArtifacts,
    config,
    updatedAt: radar.updatedAt || "",
    latestRun,
    processes,
    schedule: getSchedule(config, latestRun, processes),
    health,
    candidates: hydratedCandidates,
    ingestJobs,
    runs: hasPrecomputedStatus ? runs : runs.slice(0, runLimit),
    pagination: {
      candidates: {
        total: candidateTotal,
        limit: candidateLimit,
        hasMore: candidateTotal > candidateLimit
      },
      runs: {
        total: runTotal,
        limit: runLimit,
        hasMore: runTotal > runLimit
      }
    },
    metrics
  };
}

function normalizeLimit(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(number)));
}

module.exports = {
  createRadarStatusGetter,
  _test: {
    buildStatusResponse,
    normalizeLimit,
    selectStatusCandidates
  }
};
