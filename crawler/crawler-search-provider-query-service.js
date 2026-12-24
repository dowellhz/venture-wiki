"use strict";

const {
  createCrawlerSearchProviders,
  createWebSearchProviders
} = require("./providers/search-provider-registry.js");
const {
  dedupePagesByUrl,
  readPositiveInt
} = require("./crawler-utils.js");
const { normalizeExternalSearchHit } = require("./external-search-contract.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");

function createCrawlerSearchProviderQueryService({
  defaultSearchTimeoutMs,
  searchResultLimit,
  throwIfAborted,
  isAbortError,
  webSearchApiKey,
  deepSeekWebSearchProvider,
  searchHintMatchesCompany,
  reportCrawlProgress
} = {}) {
  function createCrawlerProviders(config = {}) {
    return createCrawlerSearchProviders({
      config,
      defaultSearchTimeoutMs,
      resultLimit: searchResultLimit,
      throwIfAborted
    });
  }

  async function fetchProvidersQueries(providers, queries, context = {}, config = {}, options = {}) {
    const settledGroups = await Promise.all((providers || []).map((provider) => (
      fetchSearchProviderQueries(provider, queries, context, config, options)
    )));
    return settledGroups.flat();
  }

  async function fetchSearchProviderQueries(provider, queries, context = {}, config = {}, options = {}) {
    const values = queries || [];
    const concurrency = readPositiveInt(context.maxConcurrentQueries, values.length || 1);
    return settleWithConcurrency(values, concurrency, async (item) => {
      throwIfAborted(context.signal);
      reportCrawlProgress(
        context,
        `正在搜索 ${provider.label}：${item.key || "公开资料"}`,
        item.query || options.subject || ""
      );
      const resultLimit = readPositiveInt(options.resultLimit, searchResultLimit);
      const first = await fetchSearchProviderPage(provider, item, context, config, options, 1);
      let pages = first.pages;
      let paginationFailure = "";
      const failures = [];
      if (shouldFetchSecondSearchPage(provider, context, pages.length, resultLimit)) {
        try {
          const second = await fetchSearchProviderPage(provider, item, context, config, options, 2);
          pages = dedupePagesByUrl([...pages, ...second.pages]);
        } catch (error) {
          if (isAbortError(error) || context.signal?.aborted) throw error;
          paginationFailure = error?.message || String(error);
          failures.push({
            code: "SEARCH_PROVIDER_PAGE_FAILED",
            causeCode: String(error?.code || ""),
            message: paginationFailure,
            statusCode: error?.statusCode || error?.status || error?.response?.status || 0,
            provider: provider.label,
            query: item.query || options.subject || "",
            queryKey: item.key || "",
            pageNo: 2
          });
        }
      }
      return {
        ...first.result,
        pages: pages.slice(0, resultLimit),
        answer: first.result.answer || "",
        paginationFailure,
        failures: [...(first.result.failures || []), ...failures]
      };
    });
  }

  async function fetchSearchProviderPage(provider, item, context, config, options, pageNo) {
    const execute = async () => {
      throwIfAborted(context.signal);
      observeExternalSearchBudget(context, "providerCalls");
      observeExternalSearchBudget(context, "searchPages");
      try {
        return await provider.search(item.query || options.subject || "", { ...context, pageNo });
      } catch (error) {
        observeExternalSearchBudget(context, "providerFailures");
        throw error;
      }
    };
    const result = context.searchCheckpoint?.run
      ? await context.searchCheckpoint.run({ provider: provider.label, query: item.query || options.subject || "", pageNo }, execute)
      : await execute();
    observeExternalSearchBudget(context, "recalledHits", result.pages?.length || 0);
    const pages = (result.pages || []).map((page, index) => normalizeExternalSearchHit({
      ...page,
      scope: config?.scope || page.scope || "",
      intent: `${provider.label}/${item.key}`,
      section: item.section || item.key || ""
    }, {
      queryItem: item,
      provider: provider.label,
      rank: index + 1
    }));
    return {
      result,
      pages: typeof options.filterPage === "function" ? pages.filter(options.filterPage) : pages
    };
  }

  function fetchWebSearchQueries(config, companyName, queries, context = {}) {
    const providers = createWebSearch(config);
    if (providers.length) {
      return fetchProvidersQueries(providers, queries, context, config, {
        subject: companyName,
        filterPage: (page) => searchHintMatchesCompany(page, companyName)
      });
    }
    return deepSeekWebSearchProvider.fetchWebSearchQueries(config, companyName, queries, context);
  }

  function fetchWebSearchGenericQueries(config, subject, queries, context = {}) {
    const providers = createWebSearch(config);
    if (providers.length) {
      return fetchProvidersQueries(providers, queries, context, config, {
        subject,
        filterPage: (page) => Boolean(page.url)
      });
    }
    return deepSeekWebSearchProvider.fetchWebSearchGenericQueries(config, subject, queries, context);
  }

  function createWebSearch(config) {
    return createWebSearchProviders({
      config,
      apiKey: webSearchApiKey(config),
      defaultSearchTimeoutMs: defaultSearchTimeoutMs + 8000,
      resultLimit: searchResultLimit,
      throwIfAborted
    });
  }

  return {
    createCrawlerProviders,
    fetchProvidersQueries,
    fetchWebSearchGenericQueries,
    fetchWebSearchQueries
  };
}

function shouldFetchSecondSearchPage(provider, context, acceptedCount, resultLimit) {
  if (provider?.supportsPaging !== true) return false;
  const maxPages = readPositiveInt(context.maxSearchPages, provider.maxSearchPages || 2);
  return maxPages > 1 && acceptedCount < resultLimit;
}

async function settleWithConcurrency(values = [], concurrency = 1, task) {
  const results = new Array(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(
    values.length,
    Math.max(1, Number.parseInt(concurrency, 10) || 1)
  );
  async function runWorker() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: "fulfilled", value: await task(values[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, runWorker));
  return results;
}

module.exports = {
  createCrawlerSearchProviderQueryService,
  settleWithConcurrency
};
