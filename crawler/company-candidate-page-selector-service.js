"use strict";

const {
  buildRawCompanyFallbackQueries,
  collectSettledFailures,
  getSettledPages,
  throwIfSettledHasAbort
} = require("./crawler-utils.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");

function createCompanyCandidatePageSelector({
  fetchProvidersQueries,
  isAbortError,
  candidateSelectionService,
  searchResultLimit,
  targetUsablePages
}) {
  return async function selectCompanyCandidatePages({
    companyName,
    selectedQueries,
    providerSettled,
    configuredPages,
    startupPages,
    webSearchSettled,
    crawlerProviders,
    context,
    config
  }) {
    let failures = [
      ...collectSettledFailures(providerSettled),
      ...collectSettledFailures(webSearchSettled)
    ];
    let selection = candidateSelectionService.select([
      ...getSettledPages(providerSettled),
      ...configuredPages,
      ...startupPages,
      ...getSettledPages(webSearchSettled)
    ], context);
    let fallbackQueries = [];
    const desiredCandidateCount = Math.min(targetUsablePages, searchResultLimit);
    if (selection.pages.length < desiredCandidateCount && crawlerProviders.length) {
      fallbackQueries = buildRawCompanyFallbackQueries(companyName, selectedQueries);
      if (fallbackQueries.length) {
        observeExternalSearchBudget(context, "queries", fallbackQueries.length);
        const fallbackSettled = await fetchProvidersQueries(
          crawlerProviders,
          fallbackQueries,
          context,
          config
        );
        throwIfSettledHasAbort(fallbackSettled, context, isAbortError);
        failures = [...failures, ...collectSettledFailures(fallbackSettled)];
        selection = candidateSelectionService.select([
          ...selection.pages,
          ...getSettledPages(fallbackSettled)
        ], context);
      }
    }
    await candidateSelectionService.observe(selection, {
      subject: companyName,
      queries: [...selectedQueries, ...fallbackQueries],
      context
    });
    return { candidatePages: selection.pages, failures, fallbackQueries };
  };
}

module.exports = { createCompanyCandidatePageSelector };
