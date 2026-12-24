"use strict";

const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const RETRYABLE_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EAI_AGAIN",
  "ENETDOWN",
  "ENETRESET",
  "ENETUNREACH",
  "EPIPE",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET"
]);
const RETRYABLE_MESSAGE_MARKERS = [
  "fetch failed",
  "network error",
  "socket hang up",
  "temporarily unavailable",
  "connection closed",
  "connection reset"
];

function inspectOpenDeepResearchTransportError(error) {
  const chain = errorChain(error);
  const status = firstFinite(chain.map((item) => item?.status));
  const code = firstText(chain.map((item) => item?.code)).toUpperCase();
  const message = firstText(chain.map((item) => item?.message)) || String(error || "");
  const normalizedMessage = chain
    .map((item) => String(item?.message || "").toLowerCase())
    .join(" | ");
  const aborted = error?.name === "AbortError" || error?.code === "ABORT_ERR";
  const explicitlyRetryable = chain.some((item) => item?.retryable === true);
  const retryable = explicitlyRetryable || RETRYABLE_CODES.has(code) || (!aborted && (
    RETRYABLE_HTTP_STATUSES.has(status)
    || RETRYABLE_MESSAGE_MARKERS.some((marker) => normalizedMessage.includes(marker))
  ));
  return {
    retryable,
    status: status || 0,
    code: code || "",
    message,
    causeCode: firstText(chain.slice(1).map((item) => item?.code)).toUpperCase(),
    causeMessage: firstText(chain.slice(1).map((item) => item?.message))
  };
}

function isRetryableOpenDeepResearchTransportError(error) {
  return inspectOpenDeepResearchTransportError(error).retryable;
}

function markOpenDeepResearchTransportRetryExhausted(error, diagnostic = null) {
  if (!error || typeof error !== "object") return error;
  error.openDeepResearchTransportRetryExhausted = true;
  error.openDeepResearchTransport = diagnostic || inspectOpenDeepResearchTransportError(error);
  return error;
}

function errorChain(error) {
  const values = [];
  const visited = new Set();
  let current = error;
  while (current && typeof current === "object" && !visited.has(current) && values.length < 6) {
    values.push(current);
    visited.add(current);
    current = current.cause;
  }
  return values;
}

function firstText(values = []) {
  return values.map((value) => String(value || "").trim()).find(Boolean) || "";
}

function firstFinite(values = []) {
  const value = values.map(Number).find((item) => Number.isFinite(item) && item > 0);
  return value || 0;
}

module.exports = {
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError,
  markOpenDeepResearchTransportRetryExhausted
};
