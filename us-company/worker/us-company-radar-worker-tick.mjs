const DEFAULT_INTERVAL_HOURS = 12;
const DEFAULT_HOUSEKEEPING_INTERVAL_MS = 15 * 60 * 1000;

export function createUsCompanyRadarWorkerTick({
  adminService,
  relationProjectionService = null,
  acquireRunLock,
  processingQueue = null,
  log = () => {},
  setRuntimeConfig = () => {},
  now = () => Date.now(),
  workerStartedAt = now(),
  defaultIntervalHours = DEFAULT_INTERVAL_HOURS,
  housekeepingIntervalMs = DEFAULT_HOUSEKEEPING_INTERVAL_MS
} = {}) {
  let running = false;
  let cycleRunning = false;
  let stopping = false;
  let lastRunAt = 0;
  let scanRetryAt = 0;
  let lastHousekeepingAt = 0;
  let lastEvidenceArchiveAt = null;
  let evidenceArchiveRunning = false;
  const evidenceArchiveController = new AbortController();

  async function runScheduledTick(reason) {
    await Promise.all([runIfDue(reason), runEvidenceArchiveIfDue()]);
  }

  async function runEvidenceArchiveIfDue() {
    if (stopping || evidenceArchiveRunning || typeof adminService.archiveExpiredEvidence !== "function") return;
    const intervalMs = Math.max(60 * 1000, Number(housekeepingIntervalMs) || DEFAULT_HOUSEKEEPING_INTERVAL_MS);
    const startedAt = now();
    if (lastEvidenceArchiveAt !== null && startedAt - lastEvidenceArchiveAt < intervalMs) return;
    evidenceArchiveRunning = true;
    lastEvidenceArchiveAt = startedAt;
    try {
      const result = await adminService.archiveExpiredEvidence({ signal: evidenceArchiveController.signal });
      if (result.archived || result.skipped) log(`expired-evidence-archive archived=${result.archived} skipped=${result.skipped}`);
    } catch (error) {
      if (!stopping) throw error;
    } finally {
      evidenceArchiveRunning = false;
    }
  }
  let lastRelationReconciliationAt = 0;

  async function runIfDue(reason) {
    if (cycleRunning || running || stopping) {
      log(`tick-skip reason=${reason} cycleRunning=${cycleRunning} running=${running} stopping=${stopping}`);
      return;
    }
    const tickStartedAt = now();
    log(`tick-start reason=${reason}`);
    cycleRunning = true;
    try {
      await adminService.recordWorkerHeartbeat?.();
      if (processingQueue?.isBusy?.()) {
        log(`tick-deferred reason=${reason} generation-active`);
        return;
      }
      const status = await readWorkerStatus();
      await adminService.reconcileHealthAlerts?.(status);
      const config = status.config || {};
      setRuntimeConfig(config);
      log(`tick-status reason=${reason} enabled=${config.enabled || ""} autoEnrich=${config.autoEnrichEnabled || ""} autoPublish=${config.autoPublishEnabled || ""} maxEnrichments=${config.maxEnrichments || ""} metrics=${formatMetrics(status.metrics)}`);
      if (config.enabled !== "1") {
        await reconcileMissingRelationsIfDue(reason);
        log(`skip reason=${reason} disabled`);
        return;
      }
      const intervalMs = Math.max(1, Number(config.intervalHours || defaultIntervalHours)) * 60 * 60 * 1000;
      const latestRunMs = Date.parse(status.latestRun?.finishedAt || status.latestRun?.startedAt || "");
      const configUpdatedMs = Date.parse(status.configUpdatedAt || "");
      const shouldRunAfterConfigChange = Number.isFinite(configUpdatedMs) && (!Number.isFinite(latestRunMs) || configUpdatedMs > latestRunMs);
      if (now() < scanRetryAt) {
        log(`scan-skip reason=lease-recovery remainingMs=${scanRetryAt - now()}`);
      } else if (status.latestRun?.status === "running" || shouldRunAfterConfigChange) {
        const cause = status.latestRun?.status === "running" ? "interrupted" : "config-updated";
        await runOnce(`${reason}:${cause}`, status);
      } else {
        const referenceMs = Number.isFinite(latestRunMs) ? Math.max(latestRunMs, lastRunAt) : Math.max(workerStartedAt, lastRunAt);
        if (referenceMs && now() - referenceMs < intervalMs) {
          log(`scan-skip reason=${reason} intervalMs=${intervalMs} remainingMs=${Math.max(0, intervalMs - (now() - referenceMs))}`);
        } else await runOnce(reason, status);
      }
      try {
        await reconcileMissingRelationsIfDue(reason);
        await runHousekeepingIfDue(reason, config, status);
      } finally {
        if (!stopping) await processingQueue?.drain();
      }
    } finally {
      log(`tick-finish reason=${reason} elapsedMs=${now() - tickStartedAt}`);
      cycleRunning = false;
    }
  }

  async function runHousekeepingIfDue(reason, config, status) {
    const intervalMs = Math.max(60 * 1000, Number(housekeepingIntervalMs) || DEFAULT_HOUSEKEEPING_INTERVAL_MS);
    const remainingMs = Math.max(0, intervalMs - (now() - lastHousekeepingAt));
    if (lastHousekeepingAt && remainingMs > 0) {
      log(`housekeeping-skip reason=${reason} remainingMs=${remainingMs}`);
      return;
    }
    await recoverCandidates(reason);
    await processPendingDiscoveryEvents(reason);
    await processExistingCandidatesIfDue(reason, config, status);
    lastHousekeepingAt = now();
  }

  async function reconcileMissingRelationsIfDue(reason) {
    if (typeof relationProjectionService?.reconcileMissingUsCompanies !== "function") return;
    const intervalMs = Math.max(60 * 1000, Number(housekeepingIntervalMs) || DEFAULT_HOUSEKEEPING_INTERVAL_MS);
    if (lastRelationReconciliationAt && now() - lastRelationReconciliationAt < intervalMs) return;
    const result = await relationProjectionService.reconcileMissingUsCompanies({
      actor: "US radar worker",
      limit: 500
    });
    lastRelationReconciliationAt = now();
    log(`reconciled-relations reason=${reason} enqueued=${result?.enqueued || 0} ok=${result?.ok !== false}`);
  }

  async function recoverCandidates(reason) {
    if (typeof adminService.runAction !== "function") return;
    const result = await adminService.runAction({
      actor: "US radar worker",
      action: "recover-candidates", summaryOnly: true,
      reason
    });
    log(`recover-candidates reason=${reason} recovered=${result?.recovered || 0}`);
  }

  async function processExistingCandidatesIfDue(reason, config = {}, status = {}) {
    if (!shouldProcessExistingCandidates(config)) {
      log(`processed-existing-skip reason=${reason} automation-disabled`);
      return;
    }
    if (!hasCandidateProcessingDemand(status)) {
      log(`processed-existing-skip reason=${reason} no-active-candidates`);
      return;
    }
    if (processingQueue) {
      await processingQueue.enqueue({ reason });
      return;
    }
    await processExistingCandidates(reason);
  }

  async function processPendingDiscoveryEvents(reason) {
    if (typeof adminService.runAction !== "function") return;
    const release = await acquireRunLock(`${reason}:discovery-events`);
    if (!release) {
      log(`processed-discovery-events-skip reason=${reason} lock-unavailable`);
      return;
    }
    try {
      const result = await adminService.runAction({
        actor: "US radar worker",
        action: "process-discovery-events",
        signal: release.signal, coordinationLease: release.lease,
        reason
      });
      log(`processed-discovery-events reason=${reason} claimed=${result?.claimed || 0} processed=${result?.processed || 0} failed=${result?.failed || 0}`);
    } finally {
      await release();
    }
  }

  async function processExistingCandidates(reason) {
    const startedAt = now();
    log(`processed-existing-start reason=${reason}`);
    const result = await adminService.runAction({
      actor: "US radar worker",
      action: "process-existing",
      reason
    });
    log(`processed-existing-finish reason=${reason} elapsedMs=${now() - startedAt} message=${result?.message || result?.action || "done"}`);
  }

  async function runOnce(reason, observed = null) {
    if (running || stopping) return;
    const release = await acquireRunLock(reason);
    if (!release) return;
    running = true;
    try {
      const status = await readWorkerStatus();
      // A manual scan or another worker may have completed while we waited.
      if (observed && (status.config?.enabled !== "1" || runVersion(status) !== runVersion(observed))) {
        log("scan-skip reason=state-changed");
        return;
      }
      release.signal?.throwIfAborted();
      setRuntimeConfig(status.config || {});
      const result = await adminService.runManualScan({
        summaryOnly: true,
        actor: "US radar worker",
        signal: release.signal, coordinationLease: release.lease,
        reason
      });
      release.signal?.throwIfAborted();
      lastRunAt = now();
      scanRetryAt = 0;
      log(`completed reason=${reason} candidates=${result?.latestRun?.found ?? 0}`);
    } catch (error) {
      if (release.signal?.aborted || error?.code === "conflict") scanRetryAt = now() + 5 * 60000;
      throw error;
    } finally {
      running = false;
      await release();
    }
  }

  function markStopping() {
    stopping = true;
    evidenceArchiveController.abort();
  }

  function readWorkerStatus() {
    if (typeof adminService.getWorkerStatus === "function") return adminService.getWorkerStatus();
    return adminService.getStatus({ candidateLimit: 1, runLimit: 1 });
  }

  return {
    runIfDue: runScheduledTick,
    runOnce,
    markStopping,
    isRunning: () => running || cycleRunning
  };
}

function runVersion({ latestRun = {}, configUpdatedAt } = {}) {
  return JSON.stringify([latestRun?.id, latestRun?.status, latestRun?.startedAt, latestRun?.finishedAt, configUpdatedAt]);
}

export function shouldProcessExistingCandidates(config = {}) {
  return config.autoEnrichEnabled === "1"
    || config.autoPublishEnabled === "1"
    || config.autoLinkEnabled === "1";
}

export function hasCandidateProcessingDemand(status = {}) {
  const active = Number(status?.metrics?.active);
  return !Number.isFinite(active) || active > 0;
}

export function formatMetrics(metrics = {}) {
  if (!metrics || typeof metrics !== "object") return "{}";
  return JSON.stringify({
    totalCandidates: metrics.totalCandidates ?? metrics.total ?? "",
    directoryItems: metrics.directoryItemCount ?? metrics.generatedCompanies ?? "",
    discovered: metrics.discovered ?? "",
    enriched: metrics.enriched ?? "",
    published: metrics.published ?? "",
    archived: metrics.archived ?? "",
    failed: metrics.failed ?? ""
  });
}

export { DEFAULT_HOUSEKEEPING_INTERVAL_MS };
