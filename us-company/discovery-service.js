const { DEFAULT_US_COMPANY_DISCOVERY_SOURCES } = require("./discovery-sources.js");
const { buildDiscoverySearchQueries } = require("./discovery-query-builder.js");
const { dedupeCandidates, looksLikeFundingItem } = require("./candidate-utils.js");
const {
  inferPublishedAtFromSearchPage,
  isWithinLookback,
  isWithinSearchLookback,
  parseRssItems,
  parseWordpressJsonItems,
  searchPageToItem
} = require("./discovery-feed-parser.js");
const {
  assessDiscoveryEvidence,
  classifyNonUsLocationSignal,
  createDiscoveryCandidateService,
  hasNonUsLocationSignal,
  isWeakDiscoveryCompanyName,
  sourceTierFromStrength
} = require("./discovery-candidate-service.js");

const DEFAULT_STRUCTURED_EXPLORATION_LIMIT = 2;

function createUsCompanyDiscoveryService({
  fetchImpl = globalThis.fetch,
  searchPort = null,
  candidateNormalizer = null,
  eventRecorder = null,
  eventProcessingService = null,
  queryPlanningService = null,
  sourceHealthService = null,
  now = () => new Date().toISOString(),
  id = defaultId
} = {}) {
  const candidateService = createDiscoveryCandidateService({ candidateNormalizer, id });

  async function discover(config = {}) {
    const sources = Array.isArray(config.sources) && config.sources.length
      ? config.sources
      : DEFAULT_US_COMPANY_DISCOVERY_SOURCES;
    const lookbackDays = Math.max(1, Number(config.lookbackDays || 14));
    const timeoutMs = Math.max(1000, Number(config.searchTimeoutSeconds || 30) * 1000);
    const maxCandidates = Math.max(1, Number(config.maxCandidates || 50));
    const discoveredAt = now();
    const discoveryRunId = String(config.discoveryRunId || "");
    const sourceResults = [];
    const candidates = [];
    const sourceHealth = typeof sourceHealthService?.readHealth === "function"
      ? await sourceHealthService.readHealth().catch(() => [])
      : [];

    for (const source of sources) {
      if (source.type === "search-only") {
        sourceResults.push(buildSourceResult(source, {
          ok: true,
          skipped: "covered by direct Bing site query"
        }));
        continue;
      }
      if (typeof sourceHealthService?.shouldRun === "function"
        && !sourceHealthService.shouldRun(source, sourceHealth)) {
        sourceResults.push(buildSourceResult(source, {
          ok: true,
          skipped: "source cooldown"
        }));
        continue;
      }
      const startedAt = Date.now();
      try {
        const result = await discoverFromSource(source, { config, timeoutMs, lookbackDays, discoveredAt, discoveryRunId });
        candidates.push(...result.candidates);
        sourceResults.push(result.sourceResult);
        await recordSourceHealth(source, result.sourceResult, Date.now() - startedAt, sourceHealth);
      } catch (error) {
        const sourceResult = buildSourceResult(source, { ok: false, error: error?.message || String(error) });
        sourceResults.push(sourceResult);
        await recordSourceHealth(source, sourceResult, Date.now() - startedAt, sourceHealth);
      }
    }
    if (isDiscoverySearchEnabled(config)) {
      const startedAt = Date.now();
      const searchDiscovery = await safeDiscoverFromSearch(config, { discoveredAt, discoveryRunId });
      candidates.push(...searchDiscovery.candidates);
      sourceResults.push(searchDiscovery.sourceResult);
      await recordSourceHealth(discoverySearchSource(), searchDiscovery.sourceResult, Date.now() - startedAt, sourceHealth);
    }
    const eventProcessing = await processPendingEvents(config, { discoveryRunId });
    if (shouldUseStructuredResults(eventProcessing, config)) {
      candidates.length = 0;
    }
    candidates.push(...eventProcessing.candidates);
    if (eventProcessing.enabled) {
      sourceResults.push(buildSourceResult({
        id: "us-company-discovery-event-extraction",
        label: "Structured event extraction",
        type: "ai-extraction",
        sourceStrength: "strong"
      }, {
        ok: eventProcessing.failed === 0,
        ...eventProcessing,
        candidates: eventProcessing.candidates.length
      }));
    }
    return {
      discoveredAt,
      candidates: dedupeCandidates(candidates).slice(0, maxCandidates),
      sourceResults
    };
  }

  async function discoverFromSource(source, { config, timeoutMs, lookbackDays, discoveredAt, discoveryRunId }) {
    const items = await fetchSourceItems(source, { timeoutMs });
    const recentItems = items.filter((item) => isWithinLookback(item.publishedAt, lookbackDays, discoveredAt));
    const fundingItems = recentItems.filter(looksLikeFundingItem);
    const shadow = await recordDiscoveryItems(
      selectStructuredDiscoveryItems(recentItems, fundingItems, config),
      source,
      { discoveredAt, discoveryRunId }
    );
    const candidates = await candidateService.buildCandidatesFromItems(fundingItems, source, { config, discoveredAt, discoveryRunId });
    const entityShadow = shouldRecordHeuristicEntityShadow(config)
      ? await recordDiscoveryCandidates(candidates, { discoveredAt, discoveryRunId })
      : skippedHeuristicEntityShadow(candidates);
    return {
      candidates,
      sourceResult: buildSourceResult(source, {
        ok: true,
        fetched: items.length,
        fundingItems: fundingItems.length,
        candidates: candidates.length,
        rejected: Math.max(0, fundingItems.length - candidates.length),
        shadow,
        entityShadow
      })
    };
  }

  async function safeDiscoverFromSearch(config = {}, options = {}) {
    try {
      return await discoverFromSearch(config, options);
    } catch (error) {
      return {
        candidates: [],
        sourceResult: buildDiscoverySearchSourceResult({ ok: false, error: error?.message || String(error) })
      };
    }
  }

  async function discoverFromSearch(config = {}, { discoveredAt, discoveryRunId = "" }) {
    if (!searchPort?.search) {
      return {
        candidates: [],
        sourceResult: buildDiscoverySearchSourceResult({ ok: true, fetched: 0, candidates: 0, skipped: "crawler unavailable" })
      };
    }
    const queryLimit = Math.max(1, Math.min(40, Number(config.discoverySearchQueryLimit || 20)));
    const availableQueries = buildDiscoverySearchQueries(config);
    const selectedQueries = typeof queryPlanningService?.plan === "function"
      ? await queryPlanningService.plan(availableQueries, { limit: queryLimit })
      : availableQueries.slice(0, queryLimit);
    const result = await searchPort.search("Overseas startup funding discovery", selectedQueries, {
      queryLimit,
      preferSectionKey: false,
      purpose: "us_company_discovery",
      requireQueryCoverage: true,
      maxCandidatePages: Math.max(12, Number(config.discoverySearchCandidatePageLimit || 24)),
      maxHydratedPages: Math.max(10, Number(config.discoverySearchHydratedPageLimit || 18)),
      targetUsablePages: Math.max(8, Number(config.discoverySearchTargetUsablePages || 12)),
      searchResultLimit: Math.max(6, Number(config.discoverySearchResultLimit || 8))
    });
    const items = (Array.isArray(result?.pages) ? result.pages : [])
      .map(searchPageToItem)
      .filter((item) => item.title || item.summary || item.link);
    const source = discoverySearchSource();
    const recentItems = items.filter((item) => isWithinSearchLookback(
      item,
      Math.max(1, Number(config.lookbackDays || 14)),
      discoveredAt,
      config
    ));
    const fundingItems = recentItems.filter(looksLikeFundingItem);
    const shadow = await recordDiscoveryItems(
      selectStructuredDiscoveryItems(recentItems, fundingItems, config),
      source,
      { discoveredAt, discoveryRunId }
    );
    await queryPlanningService?.recordRun?.(selectedQueries, result?.pages || [], {
      newEventCountByKey: shadow.insertedByQueryKey || {}
    }).catch(() => {});
    const candidates = await candidateService.buildCandidatesFromItems(fundingItems, source, { config, discoveredAt, discoveryRunId });
    const entityShadow = shouldRecordHeuristicEntityShadow(config)
      ? await recordDiscoveryCandidates(candidates, { discoveredAt, discoveryRunId })
      : skippedHeuristicEntityShadow(candidates);
    return {
      candidates,
      sourceResult: buildSourceResult(source, {
        ok: true,
        fetched: items.length,
        fundingItems: fundingItems.length,
        candidates: candidates.length,
        rejected: Math.max(0, fundingItems.length - candidates.length),
        providers: Array.isArray(result?.providers) ? result.providers : [],
        queries: selectedQueries.map((query) => query.key),
        shadow,
        entityShadow
      })
    };
  }

  async function fetchSourceItems(source, { timeoutMs }) {
    if (typeof fetchImpl !== "function") throw new Error("fetch is unavailable");
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(source.url, {
        signal: controller?.signal,
        headers: {
          "accept": source.type === "wordpress-json" ? "application/json,text/plain,*/*" : "application/rss+xml,application/xml,text/xml,text/plain,*/*",
          "user-agent": "enterprise-wiki-us-company-radar/0.1"
        }
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText || "fetch failed"}`);
      const text = await response.text();
      if (source.type === "wordpress-json") return parseWordpressJsonItems(text);
      return parseRssItems(text);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function recordDiscoveryItems(items, source, context) {
    if (typeof eventRecorder?.recordItems !== "function") {
      return { enabled: false, observed: items.length, stored: 0, failed: 0 };
    }
    return eventRecorder.recordItems(items, source, context);
  }

  async function recordDiscoveryCandidates(candidates, context) {
    if (typeof eventRecorder?.recordCandidates !== "function") {
      return { enabled: false, observed: candidates.length, stored: 0, failed: 0 };
    }
    return eventRecorder.recordCandidates(candidates, context);
  }

  async function processPendingEvents(config, context) {
    if (typeof eventProcessingService?.processPending !== "function") {
      return { enabled: false, candidates: [] };
    }
    return eventProcessingService.processPending({
      discoveryRunId: context.discoveryRunId,
      limit: Math.max(1, Number(config.discoveryEventProcessingLimit || 8)),
      maxAttempts: Math.max(1, Number(config.discoveryEventMaxAttempts || 5))
    });
  }

  async function recordSourceHealth(source, result, latencyMs, health) {
    if (typeof sourceHealthService?.record !== "function") return;
    const previous = health.find((item) => item.sourceId === source.id);
    await sourceHealthService.record(source, {
      ...result,
      previousConsecutiveFailures: previous?.consecutiveFailures || 0
    }, latencyMs).catch(() => {});
  }

  async function processPending(config = {}, context = {}) {
    return processPendingEvents(config, {
      discoveryRunId: String(context.discoveryRunId || config.discoveryRunId || "")
    });
  }

  return { discover, fetchSourceItems, discoverFromSearch, processPending };
}

function shouldUseStructuredResults(processing = {}, config = {}) {
  if (!processing.enabled || String(config.discoveryStructuredEventEnabled ?? "1") === "0") return false;
  const claimed = Number(processing.claimed || 0);
  const failed = Number(processing.failed || 0);
  return claimed === 0 || failed < claimed;
}

function selectStructuredDiscoveryItems(items = [], fundingItems = [], config = {}) {
  if (String(config.discoveryStructuredEventEnabled ?? "1") === "0") return items;
  const explorationLimit = Math.max(0, Math.min(8, Number(
    config.discoveryStructuredExplorationLimit ?? DEFAULT_STRUCTURED_EXPLORATION_LIMIT
  )));
  const fundingSet = new Set(fundingItems);
  const exploration = items.filter((item) => !fundingSet.has(item)).slice(0, explorationLimit);
  return [...fundingItems, ...exploration];
}

function shouldRecordHeuristicEntityShadow(config = {}) {
  return String(config.discoveryStructuredEventEnabled ?? "1") === "0";
}

function skippedHeuristicEntityShadow(candidates = []) {
  return {
    enabled: true,
    observed: candidates.length,
    stored: 0,
    failed: 0,
    skipped: "structured-event-authority"
  };
}

function isDiscoverySearchEnabled(config = {}) {
  return String(config.discoverySearchEnabled ?? "1") !== "0";
}

function discoverySearchSource() {
  return {
    id: "us-company-discovery-search",
    label: "US Company Discovery Search",
    type: "search",
    url: "",
    sourceStrength: "medium"
  };
}

function buildDiscoverySearchSourceResult(patch = {}) {
  return buildSourceResult(discoverySearchSource(), patch);
}

function buildSourceResult(source = {}, patch = {}) {
  return {
    id: source.id || "",
    label: source.label || source.id || "",
    type: source.type || "",
    url: source.url || "",
    sourceStrength: source.sourceStrength || "",
    sourceTier: source.sourceTier || sourceTierFromStrength(source.sourceStrength),
    ...patch
  };
}

function defaultId(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  assessDiscoveryEvidence,
  buildDiscoverySearchQueries,
  buildSourceResult,
  classifyNonUsLocationSignal,
  createUsCompanyDiscoveryService,
  hasNonUsLocationSignal,
  inferPublishedAtFromSearchPage,
  isWeakDiscoveryCompanyName,
  parseRssItems,
  parseWordpressJsonItems,
  selectStructuredDiscoveryItems,
  sourceTierFromStrength,
  shouldUseStructuredResults
};
