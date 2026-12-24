const { dedupePagesByUrl, readPositiveInt } = require("./crawler-utils.js");
const { normalizeExternalSearchHit } = require("./external-search-contract.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");
const { isAcceptedPage } = require("./public-page-result-utils.js");

function createCrawlerPageHydrationService({
  maxHydratedPages,
  minParsedTextLength,
  publicPageFetcher,
  targetUsablePages,
  throwIfAborted,
  pageMatchesCompany,
  searchHintMatchesCompany,
  isUsableSourcePage,
  hasSearchHint,
  frontierCandidateService = null
}) {
  function mergeCrawlerResults(results) {
    const pages = dedupePagesByUrl(results.flatMap((result) => result.pages || []));
    const rawPages = pages.filter(isUsableSourcePage);
    const hintPages = pages.filter((page) => !isUsableSourcePage(page) && hasSearchHint(page));
    return {
      urls: Array.from(new Set(rawPages.map((page) => page.url).filter(Boolean))),
      pages: [...rawPages, ...hintPages],
      answer: results.map((result) => result.answer).filter(Boolean).join("\n\n"),
      sourceText: results.map((result) => result.sourceText).filter(Boolean).join("\n\n"),
      text: rawPages.map((page, index) => `来源${index + 1}：${page.title || page.url || "网页来源"}\n${page.rawText}`).join("\n\n")
    };
  }

  async function hydrateCrawlerPages(companyName, result, intent = "互联网搜索", query = "", context = {}, options = {}) {
    throwIfAborted(context.signal);
    await frontierCandidateService?.recordSearchCandidates?.({
      pages: result.pages || [],
      query,
      intent,
      context
    });
    const pages = [];
    for (const page of (result.pages || []).slice(0, readPositiveInt(context.maxHydratedPages, maxHydratedPages))) {
      const hydratedPage = await hydrateCrawlerPage(companyName, page, intent, query, context, options);
      pages.push(hydratedPage);
      const usableCount = pages.filter((item) => String(item.rawText || "").trim().length >= minParsedTextLength).length;
      if (usableCount >= readPositiveInt(context.targetUsablePages, targetUsablePages)) break;
    }

    const hydratedCount = pages.filter((page) => String(page.rawText || "").trim().length >= minParsedTextLength).length;
    if (!hydratedCount && String(result.answer || "").trim().length >= minParsedTextLength) {
      upsertSearchSummaryPage(pages, companyName, result, intent, query);
    }

    const hydratedText = pages
      .filter((page) => String(page.rawText || "").trim().length >= minParsedTextLength)
      .map((page, index) => `来源${index + 1}：${page.title || page.url || "网页来源"}\n${page.rawText}`)
      .join("\n\n");
    return {
      urls: Array.from(new Set(pages.map((page) => page.url).filter(Boolean))),
      pages,
      answer: result.answer,
      sourceText: hydratedText || result.sourceText,
      text: hydratedText || ""
    };
  }

  async function hydrateCrawlerPage(companyName, page, intent = "互联网搜索", query = "", context = {}, options = {}) {
    throwIfAborted(context.signal);
    if (String(page.rawText || "").trim().length >= minParsedTextLength && page.fullText === true) {
      observeHydratedPage(context, page.rawText);
      return normalizeExternalSearchHit({
        ...page,
        intent: page.intent || intent,
        query: page.query || query
      });
    }
    if (!page.url) {
      return normalizeExternalSearchHit({
        ...page,
        intent: page.intent || intent,
        query: page.query || query
      });
    }
    const acquire = async () => {
      throwIfAborted(context.signal);
      observeExternalSearchBudget(context, "hydrationAttempts");
      const value = await publicPageFetcher.fetchPublicPage(page.url, context);
      return { ...value, checkpointAcquiredAt: new Date().toISOString() };
    };
    const fetched = context.searchCheckpoint?.run && publicPageFetcher.supportsPageCheckpoints !== true
      ? await context.searchCheckpoint.run({ operation: "hydrate-public-page-v1", url: page.url,
        refresh: context.refresh === true, allowStaleOnFailure: context.allowStaleOnFailure !== false }, acquire,
      { shouldPersist: value => isAcceptedPage(value) && String(value.text || "").trim().length >= minParsedTextLength })
      : await acquire();
    if (fetched.text && isAcceptedPage(fetched) && (options.strictCompanyMatch === false || pageMatchesCompany(fetched, companyName))) {
      observeHydratedPage(context, fetched.text);
      return normalizeExternalSearchHit({
        ...page,
        intent: page.intent || intent,
        query: page.query || query,
        title: fetched.title || page.title,
        rawText: fetched.text,
        rawMarkdown: fetched.rawMarkdown || fetched.text,
        extractionEngine: fetched.extractionEngine || "html-to-text",
        extractionQuality: fetched.extractionQuality || 0,
        extractionCandidates: fetched.extractionCandidates || [],
        sourceAcquisitionStatus: "fetched",
        fetchStatus: "fetched",
        fetchError: "",
        fetchErrorCode: "",
        fullText: true,
        crawledAt: fetched.checkpointAcquiredAt
      });
    }
    observeExternalSearchBudget(context, "fetchFailures");
    const searchSummary = String(page.searchSummary || page.searchSnippet || "").slice(0, 1200);
    return normalizeExternalSearchHit({
      ...page,
      intent: page.intent || intent,
      query: page.query || query,
      rawText: "",
      searchSnippet: "",
      searchSummary: searchSummary && (options.strictCompanyMatch === false || searchHintMatchesCompany({ ...page, searchSummary }, companyName)) ? searchSummary : "",
      sourceAcquisitionStatus: "fetch_blocked",
      fetchStatus: "failed",
      fetchError: fetched.error || "未读取到可用正文",
      fetchErrorCode: fetched.errorCode || "",
      fetchStatusCode: Number(fetched.statusCode) || 0,
      infrastructureFailure: Boolean(fetched.infrastructureFailure),
      fetchBlocked: true,
      attemptedAt: new Date().toISOString()
    });
  }

  return { hydrateCrawlerPage, hydrateCrawlerPages, mergeCrawlerResults };
}

function observeHydratedPage(context, text) {
  observeExternalSearchBudget(context, "hydratedPages");
  observeExternalSearchBudget(context, "fetchedBytes", Buffer.byteLength(String(text || ""), "utf8"));
}

function upsertSearchSummaryPage(pages, companyName, result, intent, query) {
  const summary = {
    title: `${companyName} - 搜索返回摘要`,
    intent,
    query,
    searchSummary: result.answer.slice(0, 8000),
    rawText: "",
    crawledAt: new Date().toISOString()
  };
  if (pages.length) {
    pages[0] = {
      ...pages[0],
      title: pages[0].title || summary.title,
      intent: pages[0].intent || intent,
      query: pages[0].query || query,
      searchSummary: summary.searchSummary,
      rawText: summary.rawText,
      crawledAt: summary.crawledAt
    };
    return;
  }
  pages.push({ url: "", ...summary });
}

module.exports = { createCrawlerPageHydrationService };
