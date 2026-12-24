"use strict";

function createSearchProviderFailoverPolicy({
  audit,
  isAbortError = () => false
} = {}) {
  async function run({
    subject,
    queries = [],
    channels = [],
    context = {}
  } = {}) {
    const activeChannels = (channels || []).filter((channel) => (
      channel
      && channel.enabled !== false
      && typeof channel.execute === "function"
    )).map((channel, index) => ({
      ...channel,
      role: channel.role || (index === 0 ? "primary" : "fallback")
    }));
    const primaryChannels = activeChannels.filter((channel) => channel.role === "primary");
    const supplementalChannels = activeChannels.filter((channel) => channel.role === "supplemental");
    const fallbackChannels = activeChannels.filter((channel) => channel.role === "fallback");
    const [primaryOutcomes, supplementalOutcomes] = await Promise.all([
      Promise.all(primaryChannels.map((channel) => executeChannel(channel, context))),
      Promise.all(supplementalChannels.map((channel) => executeChannel(channel, context)))
    ]);
    const eligibleFailures = primaryOutcomes.flatMap((outcome) => (
      outcome.failures
        .filter((failure) => isFailoverEligibleSearchError(failure))
        .map((failure) => ({ provider: outcome.provider, failure }))
    ));
    const primaryPages = primaryOutcomes.flatMap((outcome) => outcome.pages);
    const emptyPrimaryTriggers = primaryPages.length === 0 && eligibleFailures.length === 0
      ? primaryOutcomes
        .filter((outcome) => outcome.failures.length === 0)
        .map((outcome) => ({
          provider: outcome.provider,
          failure: createEmptySearchResultError(outcome.provider)
        }))
      : [];
    const failoverTriggers = [...eligibleFailures, ...emptyPrimaryTriggers];
    const shouldRunFallback = primaryPages.length === 0
      && failoverTriggers.length > 0
      && fallbackChannels.length > 0;
    const fallbackOutcomes = shouldRunFallback
      ? await Promise.all(fallbackChannels.map((channel) => executeChannel(channel, context)))
      : [];
    const outcomes = [...primaryOutcomes, ...supplementalOutcomes, ...fallbackOutcomes];
    const fallbackPages = fallbackOutcomes.flatMap((outcome) => outcome.pages);
    const attemptedProviders = uniqueProviders(outcomes);
    const resultProviders = uniqueProviders(outcomes.filter((outcome) => outcome.pages.length > 0));
    const attempted = shouldRunFallback;
    const resolved = attempted && fallbackPages.length > 0;

    if (attempted) {
      const detail = {
        actor: "搜索供应商故障转移",
        subject,
        queries: queries.map((item) => item?.query || String(item || "")).filter(Boolean),
        triggers: failoverTriggers.slice(0, 5).map(({ provider, failure }) => ({
          provider,
          reason: searchFailureMessage(failure),
          statusCode: searchFailureStatusCode(failure)
        })),
        primaryProviders: primaryOutcomes.map((outcome) => outcome.provider),
        fallbackProviders: fallbackOutcomes.map((outcome) => outcome.provider),
        fallbackPages: fallbackPages.length
      };
      await audit?.record?.(
        resolved
          ? "crawler.search_provider_failover.success"
          : "crawler.search_provider_failover.exhausted",
        detail
      );
      context.reportProgress?.({
        stage: "search-provider-failover",
        stageIndex: 1,
        message: resolved
          ? "主搜索服务访问受限，备用搜索渠道已接管"
          : "主搜索服务访问受限，备用搜索渠道未返回可用结果",
        detail: failoverTriggers.slice(0, 2)
          .map(({ provider, failure }) => `${provider}: ${searchFailureMessage(failure)}`)
          .join(" | ")
          .slice(0, 500)
      });
    }

    return {
      outcomes,
      byKey: Object.fromEntries(outcomes.map((outcome) => [outcome.key, outcome])),
      pages: outcomes.flatMap((outcome) => outcome.pages),
      failures: outcomes.flatMap((outcome) => outcome.failures),
      attemptedProviders,
      resultProviders,
      failover: {
        attempted,
        resolved,
        triggerProviders: Array.from(new Set(failoverTriggers.map((item) => item.provider))),
        fallbackProviders: fallbackOutcomes
          .filter((outcome) => outcome.pages.length > 0)
          .map((outcome) => outcome.provider)
      }
    };
  }

  async function executeChannel(channel, context) {
    try {
      const raw = await channel.execute();
      const outcome = normalizeSearchChannelOutcome(raw);
      const abortFailure = outcome.failures.find((failure) => isAbortFailure(failure, context, isAbortError));
      if (abortFailure) throw abortFailure;
      return {
        key: channel.key || channel.provider,
        provider: channel.provider || channel.key || "SearchProvider",
        role: channel.role,
        raw,
        ...outcome
      };
    } catch (error) {
      if (isAbortFailure(error, context, isAbortError)) throw error;
      return {
        key: channel.key || channel.provider,
        provider: channel.provider || channel.key || "SearchProvider",
        role: channel.role,
        raw: channel.emptyValue ?? [],
        pages: [],
        failures: [error]
      };
    }
  }

  return { run };
}

function partitionSearchChannelFailures(channelRun, usablePages = []) {
  const outcomes = channelRun.outcomes || [{ failures: channelRun.failures || [] }];
  const fallback = outcomes.filter(outcome => outcome.role === "fallback");
  const usableUrls = new Set(usablePages.map(page => page.url).filter(Boolean));
  const recoveredBy = fallback.filter(outcome => outcome.pages.some(page => usableUrls.has(page.url)))
    .map(outcome => outcome.provider);
  const covered = channelRun.failover?.resolved === true && recoveredBy.length > 0
    && fallback.every(outcome => outcome.failures.length === 0);
  const providerFailures = [];
  const providerWarnings = [];
  for (const outcome of outcomes) {
    for (const error of outcome.failures || []) {
      const detail = { channel: outcome.key || "", provider: outcome.provider || "",
        code: String(error?.code || "SEARCH_PROVIDER_FAILED"), message: searchFailureMessage(error),
        statusCode: searchFailureStatusCode(error),
        ...(error?.operation ? { operation: error.operation, baseUrl: error.baseUrl || "" } : {}),
        ...(error?.pageNo ? { pageNo: error.pageNo, query: error.query || "",
          queryKey: error.queryKey || "", causeCode: error.causeCode || "" } : {}) };
      if (covered && outcome.role === "primary") providerWarnings.push({ ...detail, recoveredBy });
      else providerFailures.push(detail);
    }
  }
  return { providerFailures, providerWarnings };
}

function uniqueProviders(outcomes = []) {
  return Array.from(new Set(
    outcomes.map((outcome) => String(outcome?.provider || "").trim()).filter(Boolean)
  ));
}

function partitionPageAcquisitionFailures(pages = [], usablePages = []) {
  const failures = pages.filter(page => page.fetchStatus === "failed").map(page => ({
    channel: "page-acquisition", provider: "PublicPageFetcher", code: "SEARCH_PAGE_ACQUISITION_FAILED",
    message: page.fetchError || "未读取到可用正文", causeCode: page.fetchErrorCode || "",
    statusCode: Number(page.fetchStatusCode) || 0, url: page.url || ""
  }));
  return usablePages.length ? { providerFailures: [], providerWarnings: failures }
    : { providerFailures: failures, providerWarnings: [] };
}

function createEmptySearchResultError(provider) {
  const error = new Error(`${provider || "Primary search provider"} returned no usable results`);
  error.name = "EmptySearchResultError";
  error.code = "SEARCH_PROVIDER_EMPTY";
  return error;
}

function normalizeSearchChannelOutcome(raw) {
  if (isSettledResultList(raw)) {
    return {
      pages: raw
        .filter((item) => item.status === "fulfilled")
        .flatMap((item) => normalizePages(item.value)),
      failures: raw.flatMap(item => item.status === "rejected"
        ? [item.reason] : Array.isArray(item.value?.failures) ? item.value.failures : [])
    };
  }
  if (Array.isArray(raw)) return { pages: raw, failures: [] };
  return {
    pages: normalizePages(raw),
    failures: Array.isArray(raw?.failures) ? raw.failures : []
  };
}

function normalizePages(value) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value?.pages) ? value.pages : [];
}

function isSettledResultList(value) {
  return Array.isArray(value)
    && value.length > 0
    && value.every((item) => item?.status === "fulfilled" || item?.status === "rejected");
}

function isFailoverEligibleSearchError(error) {
  const statusCode = searchFailureStatusCode(error);
  if (statusCode === 403 || statusCode === 429 || statusCode >= 500 && statusCode <= 599) return true;
  return /fetch failed|network|timeout|timed out|ECONN|EAI_AGAIN|socket/i.test(searchFailureMessage(error));
}

function searchFailureStatusCode(error) {
  for (const value of [error?.statusCode, error?.status, error?.response?.status]) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed) && parsed >= 100 && parsed <= 599) return parsed;
  }
  const match = searchFailureMessage(error).match(/\bHTTP\s+([1-5]\d{2})\b/i);
  return match ? Number.parseInt(match[1], 10) : 0;
}

function searchFailureMessage(error) {
  return String(error?.message || error || "").trim();
}

function isAbortFailure(error, context, isAbortError) {
  return Boolean(
    isAbortError(error)
    || error?.name === "AbortError"
    || (context?.signal?.aborted && /abort|cancel/i.test(searchFailureMessage(error)))
  );
}

module.exports = {
  searchFailureMessage,
  createSearchProviderFailoverPolicy,
  isFailoverEligibleSearchError,
  normalizeSearchChannelOutcome,
  partitionSearchChannelFailures,
  partitionPageAcquisitionFailures,
  searchFailureStatusCode
};
