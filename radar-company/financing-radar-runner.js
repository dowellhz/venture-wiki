"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { scanRunIdentity } = require("./financing-radar-scan-job-service.js");
const { mergeCandidates, dedupeCandidates } = require("./auto-ingest-utils.js");
const { findRadarCompanyEntry, reconcileFinancingRadarState } = require("./state.js");
const { applyRadarAutoIngestSuppressions } = require("./auto-ingest-suppression.js");

function createFinancingRadarRunner(deps = {}) {
  const id = deps.id || ((prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`);
  const runLock = deps.runLock;
  const candidateDiscoveryService = deps.candidateDiscoveryService;
  const autoIngestRunner = deps.autoIngestRunner;
  const radarStateAccess = deps.radarStateAccess;
  const stateStore = deps.stateStore;
  const audit = createAuditRecorder(stateStore?.appendAuditEvent);
  const log = deps.log || (() => {});
  const isStopping = deps.isStopping || (() => false);
  const onCompletedPass = deps.onCompletedPass || (() => {});
  let running = false;

  async function runOnce(reason, config, context = {}) {
    if (running || isStopping()) throw Object.assign(new Error("融资雷达扫描暂不可执行"), { code: "RADAR_SCAN_BUSY" });
    const releaseRunLock = await runLock.acquire(reason);
    if (!releaseRunLock) throw Object.assign(new Error("融资雷达扫描锁被占用"), { code: "RADAR_SCAN_BUSY" });
    running = true;
    try {
      if (isStopping()) throw Object.assign(new Error("融资雷达正在停止"), { code: "RADAR_WORKER_STOPPING" });
      const restored = context.scanCheckpoint?.restore();
      const resumeDiscovery = Boolean(restored && context.scanCheckpoint?.canResume?.());
      const runStartedAt = restored?.startedAt || new Date().toISOString();
      await autoIngestRunner.cleanupStaleAutoIngestRuns();
      const discovery = restored && !resumeDiscovery ? restored.discovery || Result.fail("历史扫描缺少来源完成状态，保留候选等待核验", {
        code: "RADAR_SCAN_OUTCOME_UNKNOWN", outcome: "unknown", failures: [], sources: {}
      }) : candidateDiscoveryService.discoverFinancingScan
        ? await candidateDiscoveryService.discoverFinancingScan(config, context)
        : Result.ok({ candidates: await candidateDiscoveryService.discoverFinancingCandidates(config, context), outcome: "succeeded", failures: [] });
      const candidates = resumeDiscovery ? dedupeCandidates([...(discovery.candidates || []), ...restored.candidates])
        : restored?.candidates ?? discovery.candidates;
      const discoveryStatus = { ok: discovery.ok, outcome: discovery.outcome, code: discovery.code || "",
        error: discovery.error || "", failures: discovery.failures || [], warnings: discovery.warnings || [], sources: discovery.sources || {} };
      if ((!restored || resumeDiscovery) && context.scanCheckpoint) await context.scanCheckpoint.save({
        version: 1, startedAt: runStartedAt, candidates, discovery: discoveryStatus
      });
      const state = await radarStateAccess.readReconciledState();
      const existingEntries = Array.isArray(state.entries) ? state.entries : [];
      const existingCandidates = Array.isArray(state.financingRadar?.candidates)
        ? state.financingRadar.candidates
        : [];
      const normalized = candidates
        .map((candidate) => enrichCandidate(candidate, existingEntries))
        .filter(isStorableFinancingCandidate)
        .filter((item) => item.companyName);
      const reconciledCandidates = reconcileFinancingRadarState({
        ...state,
        financingRadar: {
          ...(state.financingRadar || {}),
          candidates: mergeCandidates(normalized, existingCandidates, {
            activeLimit: config.maxCandidates,
            historyLimit: config.historyMaxCandidates
          })
        }
      }, { preserveRecords: true }).candidates;
      const merged = applyRadarAutoIngestSuppressions(
        reconciledCandidates,
        state.financingRadar?.autoIngestSuppressions
      );
      const run = {
        ...(context.job?.id ? scanRunIdentity(context.job) : { id: id("financing_radar_run"), executionAttempt: 0 }),
        status: discovery.ok ? "succeeded" : "failed",
        discoveryOutcome: discovery.outcome,
        error: discoveryStatus.error,
        code: discoveryStatus.code,
        failures: discoveryStatus.failures,
        warnings: discoveryStatus.warnings,
        sources: discoveryStatus.sources,
        startedAt: runStartedAt,
        finishedAt: new Date().toISOString(),
        at: runStartedAt,
        reason,
        lookbackDays: config.lookbackDays,
        found: normalized.length,
        stored: merged.length
      };
      const persistence = await radarStateAccess.writeRadarScan(state, {
        ...(state.financingRadar || {}),
        updatedAt: run.at,
        lookbackDays: config.lookbackDays,
        candidates: merged,
        runs: [run, ...(state.financingRadar?.runs || [])].slice(0, 50)
      }, context.job ? { jobId: context.job.id, leaseId: context.job.leaseId } : undefined);
      await audit.record("financing.radar.run", {
        actor: "融资雷达后台",
        reason,
        lookbackDays: config.lookbackDays,
        found: normalized.length,
        rejected: candidates.length - normalized.length,
        stored: merged.length,
        persistence,
        discoveryOutcome: discovery.outcome,
        failures: discoveryStatus.failures,
        warnings: discoveryStatus.warnings,
        companies: normalized.slice(0, 12).map((item) => item.companyName)
      });
      if (config.autoIngestEnabled && !isStopping()) {
        await autoIngestRunner.autoIngestFinancingCandidates(config);
      }
      log(`finished reason=${reason} outcome=${discovery.outcome} found=${normalized.length} stored=${merged.length}`);
      const result = { runId: run.id, found: normalized.length, stored: merged.length,
        discoveryOutcome: discovery.outcome, failures: discoveryStatus.failures, warnings: discoveryStatus.warnings };
      return discovery.ok ? Result.ok(result) : Result.fail(discovery.error, { ...result, code: discovery.code });
    } finally {
      running = false;
      await releaseRunLock();
      onCompletedPass(reason);
    }
  }

  function enrichCandidate(candidate, entries) {
    const matched = findRadarCompanyEntry(candidate.companyName, entries);
    return {
      ...candidate,
      status: matched ? "已存在，待更新融资历史" : "新公司，待入库",
      entryId: matched?.id || "",
      entryTitle: matched?.title || ""
    };
  }

  function isStorableFinancingCandidate(candidate = {}) {
    if (!candidate?.companyName) return false;
    if (candidate.companyIngestValidation && candidate.companyIngestValidation.ok === false) return false;
    if (candidate.companyNameQuality?.quality === "needs_ai") return false;
    return true;
  }

  return {
    isRunning: () => running,
    runOnce
  };
}

module.exports = {
  createFinancingRadarRunner
};
