"use strict";

const { normalizeExternalSearchHits } = require("./external-search-contract.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");
const {
  dedupePagesByUrl,
  diversifyPagesByQuery,
  filterExcludedSearchPages,
  readPositiveInt
} = require("./crawler-utils.js");
const { isUsefulPublicUrl } = require("./url-utils.js");

function createExternalSearchCandidateSelectionService({
  configuredSearchAdapter = null,
  isSearchNoise = () => false,
  maxCandidatePages,
  shadowRerankService = null
} = {}) {
  function select(pages = [], context = {}) {
    const normalized = normalizeExternalSearchHits(pages);
    const filtered = filterExcludedSearchPages(
      dedupePagesByUrl(normalized)
        .filter((page) => page.url && isUsefulPublicUrl(page.url))
        .filter((page) => !isSearchNoise(configuredSearchAdapter, page)),
      [
        ...(context.excludedUrls || []),
        ...(context.currentRunUrls || [])
      ]
    );
    observeExternalSearchBudget(context, "excludedUrls", filtered.excludedCount);
    return {
      candidates: filtered.pages,
      pages: diversifyPagesByQuery(
        filtered.pages,
        { rankByQueryRelevance: context.rankByQueryRelevance === true }
      ).slice(0, readPositiveInt(context.maxCandidatePages, maxCandidatePages))
    };
  }

  async function observe(selection, {
    subject = "",
    queries = [],
    context = {}
  } = {}) {
    if (!shadowRerankService?.observe) return;
    const task = shadowRerankService.observe({
      subject,
      queries,
      candidates: selection.candidates,
      legacySelected: selection.pages,
      limit: selection.pages.length,
      context
    });
    if (context.waitForShadowRerank === true) {
      await task;
      return;
    }
    void task.catch(() => {});
  }

  return { observe, select };
}

module.exports = { createExternalSearchCandidateSelectionService };
