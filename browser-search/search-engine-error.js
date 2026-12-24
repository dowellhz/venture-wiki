"use strict";

const SEARCH_ENGINE_ERROR_CODES = Object.freeze({
  TIMEOUT: "timeout",
  CAPTCHA: "captcha",
  RATE_LIMITED: "rate_limited",
  ACCESS_DENIED: "access_denied",
  PARSE_FAILED: "parse_failed",
  EMPTY_RESULT: "empty_result",
  NETWORK_ERROR: "network_error",
  UNSUPPORTED: "unsupported",
  SUSPENDED: "suspended",
  QUEUE_FULL: "queue_full"
});

class SearchEngineError extends Error {
  constructor(code, message, { engine = "", status = 0, retryable = true, affectsHealth = true, cause = null } = {}) {
    super(String(message || code || "Search engine error"), cause ? { cause } : undefined);
    this.name = "SearchEngineError";
    this.code = String(code || SEARCH_ENGINE_ERROR_CODES.NETWORK_ERROR);
    this.engine = String(engine || "");
    this.status = Number(status) || 0;
    this.retryable = Boolean(retryable);
    this.affectsHealth = Boolean(affectsHealth);
  }
}

function classifySearchEngineError(error, { engine = "" } = {}) {
  if (error instanceof SearchEngineError) return error;
  if (error?.name === "AbortError") return error;
  const message = String(error?.message || error || "Search engine request failed");
  if (/captcha|unusual traffic|challenge page/i.test(message)) {
    return new SearchEngineError(SEARCH_ENGINE_ERROR_CODES.CAPTCHA, message, { engine, cause: error, retryable: false });
  }
  if (/\b429\b|too many requests|rate limit/i.test(message)) {
    return new SearchEngineError(SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED, message, { engine, status: 429, cause: error, retryable: false });
  }
  if (/\b40[23]\b|access denied|forbidden/i.test(message)) {
    return new SearchEngineError(SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED, message, { engine, status: extractStatus(message), cause: error, retryable: false });
  }
  if (/timeout|timed out/i.test(message)) {
    return new SearchEngineError(SEARCH_ENGINE_ERROR_CODES.TIMEOUT, message, { engine, cause: error });
  }
  return new SearchEngineError(SEARCH_ENGINE_ERROR_CODES.NETWORK_ERROR, message, { engine, cause: error });
}

function createSearchEngineHttpError(engine, status) {
  const code = Number(status) === 429
    ? SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED
    : [402, 403].includes(Number(status))
      ? SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED
      : SEARCH_ENGINE_ERROR_CODES.NETWORK_ERROR;
  return new SearchEngineError(code, `${engine} HTTP ${status}`, {
    engine,
    status,
    retryable: ![SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED, SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED].includes(code)
  });
}

function createEmptySearchResultError(engine, title = "") {
  return new SearchEngineError(
    SEARCH_ENGINE_ERROR_CODES.EMPTY_RESULT,
    `${engine} returned no organic results (${title || "unknown page"})`,
    { engine, retryable: false, affectsHealth: false }
  );
}

function createUnsupportedSearchError(engine, capability) {
  return new SearchEngineError(
    SEARCH_ENGINE_ERROR_CODES.UNSUPPORTED,
    `${engine} does not support ${capability}`,
    { engine, retryable: false, affectsHealth: false }
  );
}

function createSuspendedSearchError(engine, suspendedUntil) {
  return new SearchEngineError(
    SEARCH_ENGINE_ERROR_CODES.SUSPENDED,
    `${engine} is suspended until ${new Date(suspendedUntil).toISOString()}`,
    { engine, retryable: false, affectsHealth: false }
  );
}

function createSearchQueueFullError(engine = "runtime") {
  return new SearchEngineError(
    SEARCH_ENGINE_ERROR_CODES.QUEUE_FULL,
    "Chromium browser queue is full",
    { engine, status: 503, retryable: false, affectsHealth: false }
  );
}

function extractStatus(message) {
  const match = String(message || "").match(/\b(40[23]|429)\b/);
  return match ? Number(match[1]) : 0;
}

module.exports = {
  SEARCH_ENGINE_ERROR_CODES,
  SearchEngineError,
  classifySearchEngineError,
  createEmptySearchResultError,
  createSearchEngineHttpError,
  createSearchQueueFullError,
  createSuspendedSearchError,
  createUnsupportedSearchError
};
