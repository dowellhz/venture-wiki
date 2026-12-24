"use strict";

const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429]);

function isRetryableModelError(error, { aborted = false } = {}) {
  if (error?.retryable === false) return false;
  if (aborted || error?.name === "AbortError") return false;
  if (error?.code === "OPERATION_TIME_BUDGET_EXCEEDED") return false;
  const message = String(error?.message || error || "");
  const status = Number(
    error?.status
    || error?.statusCode
    || /\bHTTP\s+(\d{3})\b/iu.exec(message)?.[1]
    || 0
  );
  if (!status) return true;
  if (status >= 500) return true;
  if (status >= 400 && status < 500) return RETRYABLE_HTTP_STATUS.has(status);
  return true;
}

module.exports = {
  isRetryableModelError
};
