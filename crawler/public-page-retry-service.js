"use strict";

const { withRetry } = require("../shared/retry.js");

function createRetryingPublicPageFetcher({
  audit,
  failureCache,
  fetchPageOnce,
  minParsedTextLength,
  pageFailureCacheTtlMs,
  pageFetchMaxAttempts,
  pageFetchRetryDelayMs,
  reportCrawlProgress,
  throwIfAborted,
  isAcceptedPage
}) {
  return async function fetchPublicPageUncached(url, context = {}) {
    const cacheKey = normalizeFailureCacheKey(url);
    const cachedFailure = cacheKey ? failureCache.get(cacheKey) : null;
    if (cachedFailure) {
      await audit.record("company.fetch.failure_cache_hit", {
        actor: "公司补全任务",
        url,
        reason: cachedFailure.error || "近期读取失败"
      });
      return { ...cachedFailure, cachedFailure: true };
    }
    const attempts = Math.max(1, pageFetchMaxAttempts);
    let lastResult = null;
    let currentAttempt = 0;
    const fetchWithRetry = withRetry(async () => {
      currentAttempt += 1;
      throwIfAborted(context.signal);
      if (currentAttempt > 1) {
        reportCrawlProgress(context, `网页正文读取失败，正在重新读取 ${currentAttempt}/${attempts}`, url);
      }
      const result = await fetchPageOnce(url, context, { attempt: currentAttempt, attempts });
      const text = String(result?.text || result?.rawMarkdown || "").trim();
      if (text.length >= minParsedTextLength && isAcceptedPage(result)) {
        if (currentAttempt > 1) {
          await audit.record("company.fetch.retry_success", {
            actor: "公司补全任务",
            url,
            attempt: currentAttempt,
            attempts
          });
        }
        return result;
      }
      lastResult = result || { url, title: "", text: "" };
      throw new PublicPageRetryError(lastResult);
    }, {
      maxAttempts: attempts,
      baseDelayMs: pageFetchRetryDelayMs,
      maxDelayMs: 3000,
      backoff: "linear",
      shouldRetry: (error) => (
        error instanceof PublicPageRetryError && isRetryablePageFailure(error.result)
      ),
      onRetry: async ({ attempt, error }) => {
        await audit.record("company.fetch.retry", {
          actor: "公司补全任务",
          url,
          attempt,
          attempts,
          reason: error.result?.error || "未读取到可用正文"
        });
      }
    });
    try {
      return await fetchWithRetry();
    } catch (error) {
      if (!(error instanceof PublicPageRetryError)) throw error;
    }
    await audit.record("company.fetch.give_up", {
      actor: "公司补全任务",
      url,
      attempts,
      reason: lastResult?.error || "多次读取后仍未获得可用正文"
    });
    if (cacheKey && isTerminalPageFailure(lastResult)) {
      failureCache.set(cacheKey, lastResult, {
        ttlMs: failureCacheTtlMsFor(lastResult, pageFailureCacheTtlMs)
      });
    }
    return lastResult || { url, title: "", text: "" };
  };
}

function normalizeFailureCacheKey(url = "") {
  try {
    const parsed = new URL(String(url || "").trim());
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function isRetryablePageFailure(result = {}) {
  return !isTerminalPageFailure(result);
}

function isTerminalPageFailure(result = {}) {
  if (result.securityBlocked === true) return true;
  const status = httpFailureStatus(result?.error);
  if ([401, 403, 404, 405, 410, 419, 451, 999].includes(status)) return true;
  const signals = new Set(result?.quality?.signals || []);
  return ["soft_404", "login_wall", "paywall", "ai_invalid"].some((signal) => signals.has(signal));
}

function failureCacheTtlMsFor(result = {}, fallbackMs = 0) {
  const status = httpFailureStatus(result?.error);
  if (status === 404 || status === 410) return Math.max(Number(fallbackMs || 0), 60 * 60 * 1000);
  return Math.max(1000, Number(fallbackMs || 0));
}

function httpFailureStatus(error = "") {
  const match = String(error || "").match(/^HTTP\s+(\d{3})\b/i);
  return match ? Number(match[1]) : 0;
}

class PublicPageRetryError extends Error {
  constructor(result = {}) {
    super(result.error || "未读取到可用正文");
    this.name = "PublicPageRetryError";
    this.result = result;
  }
}

module.exports = {
  createRetryingPublicPageFetcher,
  isRetryablePageFailure,
  isTerminalPageFailure
};
