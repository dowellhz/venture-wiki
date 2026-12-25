const { projectCandidateStatus, countCandidateMainStates, summarizeCandidateWorkflowGroups } = require("./candidate-status-projection.js");
const { collectCandidateLookupNames, entryMatchesLookupNames } = require("./admin-lookup-service.js");
const {
  applyDirectoryFilter,
  applyDirectorySearch,
  buildBlockingReasonMetrics,
  buildDirectoryMetrics,
  buildMetrics,
  entryToDirectoryItem,
  mergeDirectoryItems,
  mergeStatusCandidatesWithDirectoryItems,
  normalizeDirectoryFilter,
  normalizeDirectorySort,
  normalizeLimit,
  normalizeSearch,
  sortDirectoryCandidates
} = require("./admin-directory-candidate-service.js");
const { normalizeConfig } = require("./radar-config-service.js");
const {
  buildDiscoveryHealthAssessment,
  isActiveDiscoverySourceId
} = require("./discovery-health-alert-service.js");

function createUsCompanyAdminDirectoryService({
  readRadarState,
  readRadarStatusState = null,
  reconcileIngestJobs,
  resetStaleRunningCandidates,
  readGeneratedUsCompanyDirectoryItems,
  readDiscoveryEventMetrics = null,
  readDiscoveryQueryLedger = null,
  readDiscoverySourceHealth = null,
  readBusinessHealth = null,
  isGeneratedUsCompany = (item) => item?.publishedEntryId || item?.publishedUsCompanyId
}) {
  async function getStatus(options = {}) {
    const limit = normalizeLimit(options.candidateLimit || options.limit, 80, 300);
    if (options.activityOnly) {
      const state = readRadarStatusState
        ? (await readRadarStatusState({ activityOnly: true, candidateLimit: limit })).usCompanyRadar
        : await readRadarState({ candidatesOnly: true });
      const candidates = (state.candidates || [])
        .filter(item => ["queued", "running"].includes(item.ingestStatus))
        .slice(0, limit)
        .map(({ id, companyName, nameEn, updatedAt, ingestStatus, ingestJobId }) =>
          ({ id, companyName: companyName || nameEn, updatedAt, ingestStatus, ingestJobId }));
      return { ok: true, candidates };
    }
    const runLimit = normalizeLimit(options.runLimit, 20, 100);
    const statusState = await readPrecomputedStatusState({
      candidateLimit: limit,
      runLimit: Math.max(20, runLimit),
      ...(options.pageView ? { pageView: true } : {})
    });
    const radar = statusState?.radar || await reconcileIngestJobs(await resetStaleRunningCandidates(await readRadarState()));
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const runs = Array.isArray(radar.runs) ? radar.runs : [];
    const [directoryItems, discoveryMetrics, discoveryQueryLedger, discoverySourceHealth, businessHealth] = await Promise.all([
      readGeneratedUsCompanyDirectoryItems(),
      typeof readDiscoveryEventMetrics === "function"
        ? readDiscoveryEventMetrics().catch(() => null)
        : null,
      typeof readDiscoveryQueryLedger === "function"
        ? readDiscoveryQueryLedger().catch(() => [])
        : [],
      typeof readDiscoverySourceHealth === "function"
        ? readDiscoverySourceHealth().catch(() => null)
        : [],
      readBusinessHealth ? readBusinessHealth().catch(() => ({ unavailable: true })) : null
    ]);
    const statusCandidates = mergeStatusCandidatesWithDirectoryItems(candidates, directoryItems).map((candidate) => ({
      ...candidate, workflowProjection: projectCandidateStatus(candidate, radar.config)
    }));
    const radarCandidateCount = Number(statusState?.page?.candidates?.total ?? candidates.length);
    const runCount = Number(statusState?.page?.runs?.total ?? runs.length);
    const metrics = buildStatusMetrics({
      candidates: statusCandidates,
      directoryItems,
      precomputedMetrics: statusState?.metrics,
      radarCandidateCount
    });
    const mainStateCounts = statusState?.workflowGroups
      ? summarizeCandidateWorkflowGroups(statusState.workflowGroups, radar.config)
      : { scope: "displayedCandidates", total: statusCandidates.length, counts: countCandidateMainStates(statusCandidates) };
    metrics.ready = mainStateCounts.counts.ready || 0;
    const visibleDiscoverySourceHealth = (discoverySourceHealth || []).map((item) => ({
      ...item,
      active: isActiveDiscoverySourceId(item.sourceId)
    }));
    const discoveryHealth = buildDiscoveryHealthAssessment({
      config: radar.config,
      runs,
      discoveryMetrics,
      sourceHealth: visibleDiscoverySourceHealth
    });
    discoveryHealth.observationComplete = (!readDiscoveryEventMetrics || discoveryMetrics !== null) && discoverySourceHealth !== null;
    return {
      ok: true,
      config: normalizeConfig(radar.config),
      updatedAt: radar.updatedAt || "",
      configUpdatedAt: radar.configUpdatedAt || "",
      latestRun: statusState?.latestRun || runs[0] || null,
      candidateCount: radarCandidateCount,
      radarCandidateCount,
      directoryItemCount: directoryItems.length,
      candidates: statusCandidates.slice(0, limit),
      directoryItems,
      runs: runs.slice(0, runLimit),
      pagination: {
        candidates: { total: radarCandidateCount, limit, hasMore: radarCandidateCount > limit },
        runs: { total: runCount, limit: runLimit, hasMore: runCount > runLimit }
      },
      metrics,
      mainStateCounts,
      discoveryMetrics,
      discoveryHealth,
      businessHealth,
      discoveryQueryLedger,
      discoverySourceHealth: visibleDiscoverySourceHealth,
      sourceResults: Array.isArray(radar.sourceResults) ? radar.sourceResults : []
    };
  }

  async function getWorkerStatus() {
    const statusState = await readPrecomputedStatusState({ candidateLimit: 1, runLimit: 20 });
    if (!statusState) return getStatus({ candidateLimit: 1, runLimit: 1 });
    const radar = statusState.radar || {};
    const [discoveryMetrics, discoverySourceHealth] = await Promise.all([
      typeof readDiscoveryEventMetrics === "function"
        ? readDiscoveryEventMetrics().catch(() => null)
        : null,
      typeof readDiscoverySourceHealth === "function"
        ? readDiscoverySourceHealth().catch(() => null)
        : []
    ]);
    const visibleDiscoverySourceHealth = (discoverySourceHealth || []).map((item) => ({
      ...item,
      active: isActiveDiscoverySourceId(item.sourceId)
    }));
    const discoveryHealth = buildDiscoveryHealthAssessment({
      config: radar.config,
      runs: Array.isArray(radar.runs) ? radar.runs : [],
      discoveryMetrics,
      sourceHealth: visibleDiscoverySourceHealth
    });
    discoveryHealth.observationComplete = (!readDiscoveryEventMetrics || discoveryMetrics !== null)
      && discoverySourceHealth !== null;
    const metrics = { ...(statusState.metrics || {}) };
    const mainStateCounts = statusState.workflowGroups
      ? summarizeCandidateWorkflowGroups(statusState.workflowGroups, radar.config)
      : null;
    if (mainStateCounts) metrics.ready = mainStateCounts.counts.ready || 0;
    return {
      ok: true,
      config: normalizeConfig(radar.config),
      updatedAt: radar.updatedAt || "",
      configUpdatedAt: radar.configUpdatedAt || "",
      latestRun: statusState.latestRun || radar.runs?.[0] || null,
      candidateCount: Number(statusState.page?.candidates?.total ?? metrics.totalCandidates ?? 0),
      radarCandidateCount: Number(statusState.page?.candidates?.total ?? metrics.totalCandidates ?? 0),
      metrics,
      mainStateCounts,
      discoveryMetrics,
      discoveryHealth,
      discoverySourceHealth: visibleDiscoverySourceHealth
    };
  }

  async function readPrecomputedStatusState(options = {}) {
    if (typeof readRadarStatusState !== "function") return null;
    const state = await readRadarStatusState(options).catch(() => null);
    if (!state?.usCompanyRadarStatusPrecomputed) return null;
    return {
      radar: state.usCompanyRadar || {},
      metrics: state.usCompanyRadarMetrics || null,
      page: state.usCompanyRadarPage || null,
      latestRun: state.latestRun || null,
      workflowGroups: state.workflowGroups
    };
  }

  async function getDirectory(options = {}) {
    const radar = await reconcileIngestJobs(await readRadarState());
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const generated = mergeDirectoryItems(await readGeneratedUsCompanyDirectoryItems(), candidates.filter(isGeneratedUsCompany));
    const filter = normalizeDirectoryFilter(options.filter);
    const query = normalizeSearch(options.q || options.query);
    const pageSize = normalizeLimit(options.pageSize || options.limit, 25, 100);
    const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
    const filtered = applyDirectorySearch(applyDirectoryFilter(generated, filter), query);
    const sorted = sortDirectoryCandidates(filtered, options.sort);
    const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
    const safePage = Math.min(page, pageCount);
    const start = (safePage - 1) * pageSize;
    return {
      ok: true,
      items: sorted.slice(start, start + pageSize),
      total: sorted.length,
      metrics: buildDirectoryMetrics(generated),
      pagination: {
        page: safePage,
        pageSize,
        pageCount,
        hasPrev: safePage > 1,
        hasNext: safePage < pageCount
      },
      filter,
      q: query,
      sort: normalizeDirectorySort(options.sort)
    };
  }

  return { getDirectory, getStatus, getWorkerStatus };
}

function buildStatusMetrics({
  candidates = [],
  directoryItems = [],
  precomputedMetrics = null,
  radarCandidateCount = candidates.length
} = {}) {
  if (!precomputedMetrics) {
    return buildMetrics(candidates, {
      radarCandidateCount,
      directoryItemCount: directoryItems.length
    });
  }
  return {
    ...precomputedMetrics,
    total: candidates.length,
    totalCandidates: radarCandidateCount,
    displayedCandidates: candidates.length,
    generatedCompanies: directoryItems.length,
    directoryItemCount: directoryItems.length,
    blockingReasons: precomputedMetrics.blockingReasons || buildBlockingReasonMetrics(candidates),
    chinaCompanyClassification: precomputedMetrics.chinaCompanyClassification || buildMetrics(candidates).chinaCompanyClassification
  };
}

module.exports = {
  buildDirectoryMetrics,
  buildMetrics,
  buildStatusMetrics,
  collectCandidateLookupNames,
  createUsCompanyAdminDirectoryService,
  entryMatchesLookupNames,
  entryToDirectoryItem,
  mergeDirectoryItems,
  mergeStatusCandidatesWithDirectoryItems,
  normalizeLimit
};
