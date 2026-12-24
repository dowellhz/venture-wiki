const { createPublicPageCheckpointPipeline } = require("./public-page-checkpoint-pipeline.js");
const {
  extractTitle,
  htmlToText
} = require("./url-utils.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { Cache } = require("../shared/cache.js");
const { createAbortError } = require("../shared/retry.js");
const {
  createRetryingPublicPageFetcher,
  isRetryablePageFailure,
  isTerminalPageFailure
} = require("./public-page-retry-service.js");
const {
  buildCrawledPageResult,
  buildExtractedPageResult,
  extractPublishedAt,
  isAcceptedPage,
  isNoisyPublicText,
  limitPageHtml,
  selectBetterFailure,
  stripInternalPageFields
} = require("./public-page-result-utils.js");

function createPublicPageFetcher({
  minParsedTextLength,
  cleanPublicPageText,
  webContentExtractor,
  appendAuditEvent,
  throwIfAborted,
  isAbortError,
  signalWithTimeout,
  pageFetchTimeoutMs,
  pageFetchMaxAttempts,
  pageFetchRetryDelayMs,
  pageFailureCacheTtlMs = 15 * 60 * 1000,
  pageFailureCache = null,
  pageCacheService = null,
  pageContentQualityService = null,
  pageContentAiAuditService = null,
  publicHttpClient,
  publicPageHostLimiter = null,
  maxPageHtmlChars,
  reportCrawlProgress
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const failureCache = pageFailureCache || new Cache({
    name: "public-page-terminal-failures",
    ttlMs: pageFailureCacheTtlMs,
    maxSize: 2000
  });
  const { acquireAndReview } = createPublicPageCheckpointPipeline({
    pageContentAiAuditService,
    pageContentQualityService
  });
  const fetchStaticPage = createStaticPageFetcher({
    audit,
    cleanPublicPageText,
    maxPageHtmlChars,
    pageFetchTimeoutMs,
    publicHttpClient,
    signalWithTimeout,
    webContentExtractor
  });
  const fetchRenderedPage = createRenderedPageFetcher({
    audit,
    isAbortError,
    pageFetchTimeoutMs,
    publicHttpClient,
    reportCrawlProgress,
    signalWithTimeout,
    webContentExtractor
  });
  const fetchPageOnce = createPageFetchOnce({
    audit,
    fetchRenderedPage,
    fetchStaticPage,
    isAbortError,
    pageContentQualityService,
    reportCrawlProgress,
    acquireAndReview,
    throwIfAborted,
    webContentExtractor
  });
  const fetchPublicPageOnceWithHostLimit = createHostLimitedPageFetcher({
    audit,
    fetchPageOnce,
    publicPageHostLimiter
  });
  const fetchPublicPageUncached = createRetryingPublicPageFetcher({
    audit,
    failureCache,
    fetchPageOnce: fetchPublicPageOnceWithHostLimit,
    minParsedTextLength,
    pageFailureCacheTtlMs,
    pageFetchMaxAttempts,
    pageFetchRetryDelayMs,
    reportCrawlProgress,
    throwIfAborted,
    isAcceptedPage
  });

  async function fetchPublicPage(url, context = {}) {
    if (pageCacheService?.run && !context.searchCheckpoint?.run) {
      return pageCacheService.run(
        url,
        () => fetchPublicPageUncached(url, context),
        {
          refresh: context.refresh === true,
          allowStaleOnFailure: context.allowStaleOnFailure !== false
        }
      );
    }
    return fetchPublicPageUncached(url, context);
  }

  return {
    supportsPageCheckpoints: true,
    fetchPublicPage,
    fetchPublicPageOnce: fetchPublicPageOnceWithHostLimit,
    isNoisyPublicText
  };
}

function createHostLimitedPageFetcher({ audit, fetchPageOnce, publicPageHostLimiter }) {
  return async function fetchPublicPageOnceWithHostLimit(url, context = {}, meta = {}) {
    if (!publicPageHostLimiter?.acquire) return fetchPageOnce(url, context, meta);
    const acquisition = await publicPageHostLimiter.acquire(url, { signal: context.signal });
    if (!acquisition.ok) {
      if (acquisition.aborted) throw createAbortError();
      await audit.record("crawler.public_fetch.host_limit_rejected", {
        actor: "公开网页同域名限流",
        hostname: acquisition.hostname || "",
        code: acquisition.code || "PUBLIC_FETCH_HOST_LIMIT_FAILED",
        reason: acquisition.error,
        waitedMs: acquisition.waitedMs || 0,
        activeCount: acquisition.activeCount || 0,
        queueDepth: acquisition.queueDepth || 0
      });
      return {
        url,
        title: "",
        text: "",
        rawMarkdown: "",
        error: acquisition.error,
        errorCode: acquisition.code || "PUBLIC_FETCH_HOST_LIMIT_FAILED",
        hostThrottled: acquisition.hostThrottled === true
      };
    }
    try {
      if (acquisition.queued) {
        await audit.record("crawler.public_fetch.host_throttled", {
          actor: "公开网页同域名限流",
          hostname: acquisition.hostname,
          waitedMs: acquisition.waitedMs,
          activeAtEnqueue: acquisition.activeAtEnqueue,
          queueDepthAtEnqueue: acquisition.queueDepthAtEnqueue
        });
      }
      return await fetchPageOnce(url, context, meta);
    } finally {
      acquisition.release();
    }
  };
}

function createPageFetchOnce({
  audit,
  fetchRenderedPage,
  fetchStaticPage,
  isAbortError,
  pageContentQualityService,
  reportCrawlProgress,
  acquireAndReview,
  throwIfAborted,
  webContentExtractor
}) {
  return async function fetchPublicPageOnce(url, context = {}, meta = {}) {
    try {
      throwIfAborted(context.signal);
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("仅支持 http/https");
      reportCrawlProgress(context, "正在读取网页正文", parsed.toString());
      const reviewedStatic = await acquireAndReview(parsed.toString(), "static", context,
        () => fetchStaticPage(parsed, context, meta));
      if (isAcceptedPage(reviewedStatic) && !pageContentQualityService?.shouldRender?.(reviewedStatic.quality)) {
        return stripInternalPageFields(reviewedStatic);
      }
      if (shouldAttemptRender(reviewedStatic, { pageContentQualityService, webContentExtractor })) {
        const reviewedRendered = await acquireAndReview(parsed.toString(), "rendered", context,
          () => fetchRenderedPage(parsed, context));
        if (isAcceptedPage(reviewedRendered)) return stripInternalPageFields(reviewedRendered);
        if (!reviewedStatic.error && isAcceptedPage(reviewedStatic)) return stripInternalPageFields(reviewedStatic);
        return stripInternalPageFields(selectBetterFailure(reviewedStatic, reviewedRendered));
      }
      return stripInternalPageFields(reviewedStatic);
    } catch (error) {
      if (shouldPropagateAbort(error, context, isAbortError)) throw error;
      await audit.record("company.fetch.failure", {
        actor: "公司补全任务",
        url,
        reason: error.message,
        attempt: meta.attempt || 1,
        attempts: meta.attempts || 1
      });
      return { url, title: "", text: "", error: error.message || String(error) };
    }
  };
}

function createStaticPageFetcher({
  audit,
  cleanPublicPageText,
  maxPageHtmlChars,
  pageFetchTimeoutMs,
  publicHttpClient,
  signalWithTimeout,
  webContentExtractor
}) {
  return async function fetchStaticPage(parsed, context, meta = {}) {
    const staticRequest = signalWithTimeout(context.signal, pageFetchTimeoutMs);
    try {
      const fetched = await publicHttpClient.fetch(parsed.toString(), {
        signal: staticRequest.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml,application/pdf;q=0.8,*/*;q=0.5",
          "User-Agent": "EnterpriseWiki/1.0"
        }
      });
      if (!fetched.ok) return handleStaticFetchFailure({ audit, fetched, parsed });
      const response = fetched.response;
      const html = limitPageHtml(await response.text(), maxPageHtmlChars);
      if (html.truncated) {
        await audit.record("company.fetch.html_truncated", {
          actor: "公司补全任务",
          url: parsed.toString(),
          originalLength: html.originalLength,
          keptLength: html.value.length
        });
      }
      if (!response.ok) {
        await audit.record("company.fetch.failure", {
          actor: "公司补全任务",
          url: parsed.toString(),
          reason: `HTTP ${response.status}`,
          attempt: meta.attempt || 1,
          attempts: meta.attempts || 1
        });
        return buildStaticHttpFailure({ fetched, html: html.value, parsed, response });
      }
      const extracted = webContentExtractor?.extract
        ? await webContentExtractor.extract(html.value, {
          url: parsed.toString(),
          title: extractTitle(html.value) || parsed.hostname,
          signal: context.signal
        })
        : null;
      const fallbackText = webContentExtractor?.extract
        ? ""
        : cleanPublicPageText(htmlToText(html.value));
      return {
        ...buildExtractedPageResult({
          parsed,
          html: html.value,
          extracted,
          extractedText: String(extracted?.text || "").trim(),
          fallbackText
        }),
        finalUrl: fetched.url || response.url || parsed.toString(),
        rawHtml: html.value,
        statusCode: response.status
      };
    } finally {
      staticRequest.clear();
    }
  };
}

async function handleStaticFetchFailure({ audit, fetched, parsed }) {
  if (fetched.securityBlocked) {
    await audit.record("crawler.public_fetch.blocked", {
      actor: "公开网页安全策略",
      url: fetched.url || parsed.origin,
      reason: fetched.error,
      code: fetched.code || "PUBLIC_URL_BLOCKED"
    });
  }
  return {
    url: parsed.toString(),
    finalUrl: fetched.url || parsed.toString(),
    title: parsed.hostname,
    text: "",
    rawMarkdown: "",
    statusCode: 0,
    error: fetched.error,
    errorCode: fetched.code || "PUBLIC_FETCH_FAILED",
    securityBlocked: fetched.securityBlocked === true,
    extractionEngine: "static-http"
  };
}

function buildStaticHttpFailure({ fetched, html, parsed, response }) {
  return {
    url: parsed.toString(),
    finalUrl: fetched.url || response.url || parsed.toString(),
    title: extractTitle(html) || parsed.hostname,
    text: "",
    rawMarkdown: "",
    rawHtml: html,
    statusCode: response.status,
    error: `HTTP ${response.status}`,
    extractionEngine: "static-http"
  };
}

function createRenderedPageFetcher({
  audit,
  isAbortError,
  pageFetchTimeoutMs,
  publicHttpClient,
  reportCrawlProgress,
  signalWithTimeout,
  webContentExtractor
}) {
  return async function fetchRenderedPage(parsed, context) {
    let crawled;
    const renderRequest = signalWithTimeout(context.signal, Math.max(pageFetchTimeoutMs, 30000));
    try {
      reportCrawlProgress(context, "静态正文不可用，正在升级浏览器渲染", parsed.toString());
      crawled = await webContentExtractor.extractUrl(parsed.toString(), {
        title: parsed.hostname,
        signal: renderRequest.signal,
        refresh: context.refresh === true
      });
    } catch (error) {
      if (shouldPropagateAbort(error, context, isAbortError)) throw error;
      await audit.record("company.fetch.render_failure", {
        actor: "公司补全任务",
        url: parsed.toString(),
        reason: error.message || String(error)
      });
      return {
        url: parsed.toString(),
        title: parsed.hostname,
        text: "",
        rawMarkdown: "",
        error: error.message || String(error),
        extractionEngine: crawled?.engine || "browser-renderer",
        errorCode: crawled?.errorCode || "RENDERER_EXCEPTION",
        infrastructureFailure: true,
        fetchBlocked: true
      };
    } finally {
      renderRequest.clear();
    }
    const renderedUrl = crawled?.finalUrl || crawled?.url || parsed.toString();
    const finalUrlValidation = await publicHttpClient.validateUrl(renderedUrl);
    if (!finalUrlValidation.ok) {
      await audit.record("crawler.public_fetch.blocked", {
        actor: "公开网页安全策略",
        url: finalUrlValidation.url || parsed.origin,
        reason: finalUrlValidation.error,
        code: finalUrlValidation.code || "PUBLIC_URL_BLOCKED",
        stage: "render-final-url"
      });
      return {
        url: parsed.toString(),
        finalUrl: finalUrlValidation.url || renderedUrl,
        title: parsed.hostname,
        text: "",
        rawMarkdown: "",
        error: finalUrlValidation.error,
        errorCode: finalUrlValidation.code || "PUBLIC_URL_BLOCKED",
        securityBlocked: true,
        extractionEngine: crawled?.engine || "browser-renderer",
        fetchBlocked: true
      };
    }
    return buildCrawledPageResult({
      parsed,
      crawled,
      crawledText: String(crawled?.text || "").trim()
    });
  };
}

function shouldAttemptRender(page, { pageContentQualityService, webContentExtractor }) {
  if (!webContentExtractor?.extractUrl || page.securityBlocked === true) return false;
  if (pageContentQualityService?.shouldRender) {
    return pageContentQualityService.shouldRender(page.quality);
  }
  return !isAcceptedPage(page);
}

function shouldPropagateAbort(error, context, isAbortError) {
  return Boolean(context.signal?.aborted && isAbortError(error));
}

module.exports = {
  createPublicPageFetcher,
  extractPublishedAt,
  isRetryablePageFailure,
  isTerminalPageFailure,
  isNoisyPublicText,
  limitPageHtml
};
