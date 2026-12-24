"use strict";

// Keep transport failures out of the evidence/quality retry counters. The
// underlying task ledger still charges every request, including failed probes.
const MAX_PROBES = 6;
const HOUR = 3600000;

function modelServiceFailure(error) {
  const code = String(error?.code || error?.cause?.code || "");
  if (/^(ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|MODEL_TIMEOUT)$/.test(code)) return code;
  const message = String(error?.message || error?.error || "");
  // Structured model Result wrappers may only preserve the HTTP label.
  const status = Number(error?.status || error?.statusCode || message.match(/\bHTTP (\d{3})\b/)?.[1]);
  if ([401, 402, 403, 408, 429].includes(status) || (status >= 500 && status < 600)) return "HTTP_" + status;
  return "";
}

function serviceWait(previous, code, now) {
  const at = Date.parse(now);
  const attempts = Number(previous?.attempts || 0) + 1;
  const startedAt = previous?.startedAt || now;
  const delay = Math.min(12 * HOUR, HOUR / 2 * 2 ** (attempts - 1));
  const exhausted = !Number.isSafeInteger(attempts) || attempts < 1 || attempts >= MAX_PROBES
    || !Number.isFinite(at - Date.parse(startedAt)) || at + delay > Date.parse(startedAt) + 3 * 24 * HOUR;
  return { code, attempts, startedAt, exhausted, nextRetryAt: exhausted ? "" : new Date(at + delay).toISOString() };
}

module.exports = { modelServiceFailure, serviceWait, MAX_PROBES };
