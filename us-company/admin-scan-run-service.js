const { mergeCandidateSnapshot } = require("./candidate-snapshot-merge-service.js");
const { buildDiscoveryHealthAssessment } = require("./discovery-health-alert-service.js");
const { normalizeConfig } = require("./radar-config-service.js");
const { Result } = require("../shared/result.js");

function createUsCompanyAdminScanRunService({
  readRadarState,
  writeRadarState,
  getStatus,
  audit,
  discoveryService,
  enrichCandidateList,
  applyAutomation,
  enqueueCandidateProcessing = null,
  acquireScanLease = null,
  readDiscoveryEventMetrics = null,
  readDiscoverySourceHealth = null
}) {
  async function runManualScan(payload = {}) {
    if (!acquireScanLease || payload.coordinationLease) return executeScan(payload);
    const release = await acquireScanLease();
    if (!release) return Result.ok({ skipped: true, reason: "scan_lease_active" });
    try { return await executeScan({ ...payload, signal: release.signal, coordinationLease: release.lease }); }
    finally { await release(); }
  }

  async function executeScan(payload = {}) {
    if (typeof discoveryService?.discover !== "function") {
      return Result.fail("US 雷达发现服务不可用", { code: "dependency_unavailable", retryable: true });
    }
    const startedAt = new Date().toISOString();
    const runId = id("us_company_radar_run");
    const initial = await readRadarState({ metadataOnly: true });
    const config = normalizeConfig({ ...initial.config, ...(payload.config || {}) });
    const activeRun = { id: runId, reason: payload.reason || "manual", status: "running", startedAt,
      heartbeatAt: startedAt, nextStep: "discover", leaseTaskId: payload.coordinationLease?.taskId || "" };
    await writeRadarState({ ...initial, runs: [activeRun, ...(initial.runs || [])].slice(0, 50),
      coordinationLease: payload.coordinationLease });
    let discoverySaved = false;
    try {
      payload.signal?.throwIfAborted();
      const discovery = await discoveryService.discover({ ...config, discoveryRunId: runId, signal: payload.signal });
      const { radar, enrichedCandidates, reconciledCandidates, automation } = await prepareCandidates(
        discovery.candidates, config, payload, { includeTotals: true, enrichEmpty: true }
      );
      const previousRuns = (radar.runs || []).filter(item => item.id !== runId);
      const run = buildCompletedRun({
        runId,
        startedAt,
        payload,
        discovery,
        finalCandidates: automation.candidates,
        enrichedCandidates,
        reconciledCandidates,
        automation,
        processingMode: enqueueCandidateProcessing ? "queued" : "inline"
      });
      if (radar.candidateTotals) {
        run.stored = radar.candidateTotals.stored;
        run.enriched = radar.candidateTotals.enriched;
      }
      run.discoveryHealth = await assessDiscoveryHealth(run, previousRuns, config);
      await writeRadarState({
        ...radar,
        config: radar.configUpdatedAt === initial.configUpdatedAt ? config : radar.config,
        updatedAt: run.finishedAt,
        sourceResults: discovery.sourceResults || [],
        candidates: automation.candidates,
        runs: [run, ...previousRuns].slice(0, 50),
        coordinationLease: payload.coordinationLease
      });
      discoverySaved = true;
      if (enqueueCandidateProcessing) {
        const queued = await enqueueCandidateProcessing({ actor: payload.actor, reason: "scan-completed" });
        if (queued?.ok === false) throw new Error(queued.error || "Candidate processing queue failed");
      }
      await recordScanAudit(payload, run, discovery.sourceResults || []);
      if (!acquireScanLease) await recordDiscoveryHealthAlert(payload, runId, run.discoveryHealth);
      return {
        ...(payload.summaryOnly ? { ok: true, latestRun: run } : await getStatus()),
        action: "scan",
        message: enqueueCandidateProcessing
          ? `扫描完成，发现 ${run.found} 条候选，已提交后台处理。`
          : `扫描完成：发现 ${run.found} 条候选，自动链接 ${run.autoLinked} 条，自动入库 ${run.autoPublished} 条，自动忽略 ${automation.archived || 0} 条。`
      };
    } catch (error) {
      if (error?.code !== "conflict" && !payload.signal?.aborted) {
        const latest = await readRadarState({ metadataOnly: true });
        await writeRadarState({ ...latest, coordinationLease: payload.coordinationLease,
          runs: [{ ...(latest.runs || []).find((item) => item.id === runId), ...activeRun, status: discoverySaved ? "succeeded" : "failed", finishedAt: new Date().toISOString(),
            nextStep: discoverySaved ? "enqueue_processing" : "retry_discovery", error: error?.message || String(error) },
          ...(latest.runs || []).filter((item) => item.id !== runId)].slice(0, 50) });
      }
      throw error;
    }
  }

  async function prepareCandidates(discovered, config, payload, { includeTotals = false, enrichEmpty = false } = {}) {
    payload.signal?.throwIfAborted();
    const radar = await readRadarState(enqueueCandidateProcessing && !discovered.length
      ? { metadataOnly: true, includeTotals }
      : { trackChanges: true });
    const candidates = mergeCandidateSnapshot(discovered, radar.candidates || [], config.maxCandidates);
    const enrichInline = !enqueueCandidateProcessing && config.autoEnrichEnabled === "1" && (discovered.length || enrichEmpty);
    const enrichedCandidates = enrichInline ? await enrichCandidateList(candidates, config) : candidates;
    const reconciledCandidates = reconcileCandidatesAfterEnrichment(enrichedCandidates, config.maxCandidates);
    const automation = enqueueCandidateProcessing
      ? { candidates: reconciledCandidates, linked: 0, published: 0, archived: 0 }
      : await applyAutomation(reconciledCandidates, config, payload.actor || "US radar");
    payload.signal?.throwIfAborted();
    return { radar, enrichedCandidates, reconciledCandidates, automation };
  }

  async function assessDiscoveryHealth(run, previousRuns, config) {
    const [discoveryMetrics, discoverySourceHealth] = await Promise.all([
      typeof readDiscoveryEventMetrics === "function"
        ? readDiscoveryEventMetrics().catch(() => null)
        : null,
      typeof readDiscoverySourceHealth === "function"
        ? readDiscoverySourceHealth().catch(() => [])
        : []
    ]);
    return buildDiscoveryHealthAssessment({
      config, runs: [run, ...previousRuns],
      discoveryMetrics,
      sourceHealth: discoverySourceHealth
    });
  }

  async function recordScanAudit(payload, run, sources) {
    await audit.record("us_company.radar.scan", {
      actor: payload.actor || "US radar",
      found: run.found,
      stored: run.stored,
      enriched: run.enriched,
      autoLinked: run.autoLinked,
      autoPublished: run.autoPublished,
      sources
    });
  }

  async function recordDiscoveryHealthAlert(payload, runId, discoveryHealth) {
    const alerts = discoveryHealth.alerts.filter((alert) => alert.notify);
    if (!alerts.length) return;
    await audit.record("us_company.radar.discovery_health_alert", {
      actor: payload.actor || "US radar",
      runId,
      status: discoveryHealth.status,
      alerts
    });
  }

  async function processPendingDiscoveryEvents(payload = {}) {
    if (!acquireScanLease || payload.coordinationLease) return executePendingDiscoveryEvents(payload);
    const release = await acquireScanLease();
    if (!release) return Result.ok({ skipped: true, reason: "scan_lease_active" });
    try { return await executePendingDiscoveryEvents({ ...payload, signal: release.signal, coordinationLease: release.lease }); }
    finally { await release(); }
  }

  async function executePendingDiscoveryEvents(payload = {}) {
    if (typeof discoveryService?.processPending !== "function") {
      return { action: "process-discovery-events", claimed: 0, message: "发现事件处理器不可用。" };
    }
    const initial = await readRadarState({ metadataOnly: true });
    const config = normalizeConfig({ ...initial.config, ...(payload.config || {}) });
    const processing = await discoveryService.processPending(config, {
      discoveryRunId: String(payload.discoveryRunId || ""), signal: payload.signal
    });
    if (!processing.enabled || !processing.claimed) {
      return {
        action: "process-discovery-events",
        ...processing,
        message: "没有待处理的海外公司发现事件。"
      };
    }
    const { radar, enrichedCandidates, reconciledCandidates, automation } = await prepareCandidates(
      processing.candidates, config, payload
    );
    await writeRadarState({ ...radar, candidates: automation.candidates, updatedAt: new Date().toISOString(),
      coordinationLease: payload.coordinationLease });
    if (enqueueCandidateProcessing) await enqueueCandidateProcessing({ actor: payload.actor, reason: "discovery-events" });
    await audit.record("us_company.discovery.pending_processed", {
      actor: payload.actor || "US radar",
      claimed: processing.claimed,
      processed: processing.processed,
      rejected: processing.rejected,
      failed: processing.failed,
      persistenceFailed: processing.persistenceFailed || 0,
      candidates: processing.candidates.length,
      deduplicatedAfterEnrichment: countNewlyMergedCandidates(enrichedCandidates, reconciledCandidates),
      autoLinked: automation.linked,
      autoPublished: automation.published
    });
    return {
      action: "process-discovery-events",
      ...processing,
      autoLinked: automation.linked,
      autoPublished: automation.published,
      message: `处理发现事件 ${processing.claimed} 条，形成候选 ${processing.candidates.length} 条。`
    };
  }

  return { processPendingDiscoveryEvents, runManualScan };
}

function buildCompletedRun({
  runId,
  startedAt,
  payload,
  discovery,
  finalCandidates,
  enrichedCandidates,
  reconciledCandidates,
  automation,
  processingMode
}) {
  return {
    id: runId,
    reason: payload.reason || "manual",
    status: "succeeded",
    startedAt,
    finishedAt: new Date().toISOString(),
    processingMode,
    found: discovery.candidates.length,
    stored: finalCandidates.length,
    enriched: finalCandidates.filter((candidate) => candidate.enrichmentStatus === "succeeded").length,
    deduplicatedAfterEnrichment: countNewlyMergedCandidates(enrichedCandidates, reconciledCandidates),
    autoLinked: automation.linked,
    autoPublished: automation.published,
    autoCreated: automation.created || 0,
    autoReusedExisting: automation.reusedExisting || 0,
    autoUpdatedExisting: automation.updatedExisting || 0,
    sourceSummary: summarizeSourceResults(discovery.sourceResults),
    sourceResults: discovery.sourceResults || []
  };
}

function countNewlyMergedCandidates(before, after) {
  const alreadyMerged = new Set(before.filter((candidate) => candidate.mergedIntoCandidateId).map((candidate) => candidate.id));
  return after.filter((candidate) => candidate.mergedIntoCandidateId && !alreadyMerged.has(candidate.id)).length;
}

function reconcileCandidatesAfterEnrichment(candidates = [], maxCandidates = 100) {
  return mergeCandidateSnapshot(candidates, [], maxCandidates);
}

function summarizeSourceResults(results = []) {
  const list = Array.isArray(results) ? results : [];
  return {
    total: list.length,
    ok: list.filter((item) => item.ok).length,
    failed: list.filter((item) => !item.ok).length,
    fetched: list.reduce((sum, item) => sum + (Number(item.fetched) || 0), 0),
    fundingItems: list.reduce((sum, item) => sum + (Number(item.fundingItems) || 0), 0),
    candidates: list.reduce((sum, item) => sum + (Number(item.candidates) || 0), 0),
    rejected: list.reduce((sum, item) => sum + (Number(item.rejected) || 0), 0)
  };
}

function id(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  createUsCompanyAdminScanRunService,
  reconcileCandidatesAfterEnrichment,
  summarizeSourceResults
};
