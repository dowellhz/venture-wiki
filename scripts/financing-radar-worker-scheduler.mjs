export function createFinancingRadarWorkerScheduler(deps = {}) {
  const {
    envFile,
    financingAutoIngestRunner,
    getRuntimeEnvValue = () => "",
    log = () => {},
    radarRunner,
    consumeManualScanJob = null,
    observePublications = null,
    consumeManualEvidence = null,
    stopManualEvidence = null,
    assertStorageReady = () => {},
    readEnvFile,
    readPersistedLatestRunMs,
    readPositiveInt = (value, fallback) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
    },
    refreshProcessEnv,
    workerConfigReader,
    stateStore,
    currentDateKey,
    isRunAtDue,
    defaultPollMs,
    defaultMaintenancePollMs = 10 * 60 * 1000,
    startDelayMs,
    recycleAfterPasses,
    processExit = (code) => process.exit(code),
    setIntervalFn = setInterval,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    clearIntervalFn = clearInterval,
    nowMs = Date.now
  } = deps;

  const activePasses = new Set();
  let autoIngestRunning = false;
  let stopping = false;
  let stopTask = null;
  let timer = null;
  let lastRunAt = 0;
  let lastRunAtDateKey = "";
  let completedPassCount = 0;
  let recycleRequested = false;
  let scheduledPassRunning = false;
  let intervalBaselineInitialized = false;
  let lastMaintenanceStartedAt = 0;

  function schedule() {
    const config = workerConfigReader.readSyncFallback();
    if (config.runOnStart) {
      setTimeoutFn(() => runIfDue("startup").catch(reportFailure), startDelayMs).unref?.();
    }
    setTimeoutFn(() => runIfDue("interval").catch(reportFailure), startDelayMs).unref?.();
    timer = setIntervalFn(
      () => runIfDue("interval").catch(reportFailure),
      readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_POLL_MS"), defaultPollMs)
    );
  }

  function stop(exitCode = 0) {
    if (stopping) return stopTask;
    stopping = true;
    if (timer) clearIntervalFn(timer);
    const finish = () => {
      log("stopped");
      processExit(Number.isFinite(exitCode) ? exitCode : 0);
    };
    if (!stopManualEvidence && !activePasses.size) return finish();
    let deadline;
    const expired = new Promise(resolve => { deadline = setTimeoutFn(() => {
      log("worker shutdown deadline exceeded; persisted work will recover after lease expiry");
      resolve();
    }, 10000); });
    stopTask = Promise.race([
      Promise.allSettled([...activePasses, Promise.resolve().then(() => stopManualEvidence?.())])
        .then(results => { for (const result of results) if (result.status === "rejected") log(`worker shutdown failed: ${result.reason?.message || result.reason}`); }),
      expired
    ]).finally(() => { clearTimeoutFn(deadline); finish(); });
    return stopTask;
  }

  function trackPass(operation) {
    if (stopping) return Promise.resolve();
    const pass = Promise.resolve().then(operation).finally(() => activePasses.delete(pass));
    activePasses.add(pass);
    return pass;
  }
  function runManualOnce() { return trackPass(runManualPass); }
  function runIfDue(reason) {
    if (recycleRequested && !stopping) return stop(0);
    return trackPass(() => runScheduledPassExclusive(reason));
  }
  function autoIngestPendingIfIdle(config) { return trackPass(() => runAutoIngestPass(config)); }

  async function runManualPass() {
    if (stopping) return;
    const env = await readEnvFile(envFile);
    if (stopping) return;
    refreshProcessEnv(env);
    assertStorageReady();
    const config = { ...workerConfigReader.read(env), enabled: true };
    if (stopping) return;
    lastRunAt = nowMs();
    intervalBaselineInitialized = true;
    await radarRunner.runOnce("manual", config);
    lastMaintenanceStartedAt = nowMs();
  }

  async function runScheduledPassExclusive(reason) {
    if (scheduledPassRunning) return;
    scheduledPassRunning = true;
    try {
      await runScheduledPass(reason);
    } finally {
      scheduledPassRunning = false;
    }
  }

  async function runScheduledPass(reason) {
    if (stopping) return;
    const env = await readEnvFile(envFile);
    if (stopping) return;
    refreshProcessEnv(env);
    assertStorageReady();
    if (typeof consumeManualScanJob === "function") {
      const consumed = await consumeManualScanJob();
      if (stopping) return;
      if (consumed) {
        lastRunAt = nowMs();
        intervalBaselineInitialized = true;
        lastMaintenanceStartedAt = nowMs();
        markCompletedPass("manual-job");
        return;
      }
    }
    const config = workerConfigReader.read(env);
    if (!config.enabled) {
      log(`skip reason=${reason} disabled`);
      return;
    }
    const maintenanceDue = reason === "interval" && isMaintenanceDue();
    if (maintenanceDue && !stopping && !radarRunner.isRunning() && !autoIngestRunning && consumeManualEvidence) {
      const recovery = await consumeManualEvidence(config);
      if (stopping) return;
      if (!recovery.ok) reportFailure(new Error(recovery.error));
      if (recovery.sources?.blocked) log(`来源恢复已达上限，保留记录等待核验：${JSON.stringify(recovery.sources.blockedIds)}`);
      if (recovery.sources?.failures?.length) reportFailure(new Error(`来源恢复未确认：${JSON.stringify(recovery.sources.failures)}`));
    }
    if (stopping) return;
    if (maintenanceDue && config.autoIngestEnabled && observePublications) {
      await observePublications().catch(reportFailure);
    }
    if (maintenanceDue && !stopping) await autoIngestPendingIfIdle(config);
    if (stopping) return;
    const now = nowMs();
    if (config.runAt) {
      const dateKey = currentDateKey();
      if (!isRunAtDue(now, config.runAt) || lastRunAtDateKey === dateKey) return;
      lastRunAtDateKey = dateKey;
    } else {
      if (!intervalBaselineInitialized) intervalBaselineInitialized = await refreshIntervalBaseline();
      if (lastRunAt && now - lastRunAt < config.intervalMs) return;
    }
    if (stopping) return;
    lastRunAt = nowMs();
    intervalBaselineInitialized = true;
    await radarRunner.runOnce(reason, config);
    lastMaintenanceStartedAt = nowMs();
  }

  async function refreshIntervalBaseline() {
    const latestRunMs = await readPersistedLatestRunMs().catch((error) => {
      log(`interval-baseline-error ${error?.message || String(error)}`);
      return null;
    });
    if (latestRunMs === null) return false;
    if (latestRunMs && latestRunMs > lastRunAt) {
      lastRunAt = latestRunMs;
      log(`interval-baseline latestRunAt=${new Date(latestRunMs).toISOString()}`);
    }
    return true;
  }

  function isMaintenanceDue() {
    const pollMs = readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_MAINTENANCE_POLL_MS"),
      defaultMaintenancePollMs
    );
    const now = nowMs();
    if (lastMaintenanceStartedAt && now - lastMaintenanceStartedAt < pollMs) return false;
    lastMaintenanceStartedAt = now;
    return true;
  }

  async function runAutoIngestPass(config) {
    if (radarRunner.isRunning() || autoIngestRunning || stopping || !config.autoIngestEnabled) return;
    assertStorageReady();
    autoIngestRunning = true;
    try {
      await financingAutoIngestRunner.autoIngestFinancingCandidates(config);
    } catch (error) {
      reportFailure(error);
    } finally {
      autoIngestRunning = false;
      markCompletedPass("auto-ingest");
    }
  }

  function markCompletedPass(reason) {
    completedPassCount += 1;
    if (!recycleAfterPasses || recycleRequested || completedPassCount < recycleAfterPasses) return;
    recycleRequested = true;
    if (timer) clearIntervalFn(timer);
    log(`recycling after ${completedPassCount} completed passes; last=${reason}`);
    setTimeoutFn(() => stop(0), 100).unref?.();
  }

  function reportFailure(error) {
    const message = error?.message || String(error);
    const context = [
      error?.code ? `code=${error.code}` : "",
      error?.candidateId ? `candidate=${error.candidateId}` : "",
      error?.stage ? `stage=${error.stage}` : ""
    ].filter(Boolean).join(" ");
    log(`failed${context ? ` ${context}` : ""}: ${message}`);
    stateStore.appendAuditEvent("financing.radar.failure", {
      actor: "融资雷达后台",
      reason: message,
      code: error?.code || "",
      candidateId: error?.candidateId || "",
      stage: error?.stage || ""
    }).catch(() => {});
  }

  return {
    autoIngestPendingIfIdle,
    markCompletedPass,
    reportFailure,
    runIfDue,
    runManualOnce,
    schedule,
    stop
  };
}
