"use strict";

const LOW_YIELD_SAMPLE_MIN = 20;
const VERY_LOW_YIELD_RATIO = 0.03;
const LOW_YIELD_RATIO = 0.1;
const VERY_LOW_YIELD_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOW_YIELD_INTERVAL_MS = 12 * 60 * 60 * 1000;

function createUsCompanyDiscoverySourceHealthService({
  store = null,
  now = () => new Date().toISOString()
} = {}) {
  async function readHealth() {
    if (typeof store?.readDiscoverySourceHealth !== "function") return [];
    return store.readDiscoverySourceHealth();
  }

  function shouldRun(source = {}, health = []) {
    const record = health.find((item) => item.sourceId === source.id);
    const nowMs = Date.parse(now());
    if (record?.nextRetryAt && Date.parse(record.nextRetryAt) > nowMs) return false;
    const adaptiveIntervalMs = sourceAdaptiveIntervalMs(source, record);
    if (!adaptiveIntervalMs) return true;
    const lastRunMs = Date.parse(record?.lastRunAt || "");
    return !Number.isFinite(lastRunMs) || nowMs - lastRunMs >= adaptiveIntervalMs;
  }

  async function record(source = {}, result = {}, latencyMs = 0) {
    if (typeof store?.recordDiscoverySourceHealth !== "function") return;
    const failureCount = result.ok ? 0 : Math.max(1, Number(result.previousConsecutiveFailures || 0) + 1);
    await store.recordDiscoverySourceHealth({
      sourceId: source.id || result.id || "",
      sourceType: source.type || result.type || "",
      sourceUrl: source.url || result.url || "",
      ok: result.ok !== false,
      fetched: Number(result.fetched || 0),
      newEvents: Number(result.shadow?.inserted || 0),
      latencyMs: Math.max(0, Number(latencyMs || 0)),
      lastRunAt: now(),
      nextRetryAt: result.ok === false ? retryAt(failureCount, now) : "",
      error: String(result.error || "").slice(0, 500),
      httpStatus: extractHttpStatus(result.error),
      skipped: String(result.skipped || "")
    });
  }

  return { readHealth, record, shouldRun };
}

function extractHttpStatus(error = "") {
  const match = String(error || "").match(/\b([45]\d{2})\b/);
  return match ? Number(match[1]) : 0;
}

function retryAt(failureCount, now) {
  const nowValue = typeof now === "function" ? now() : now;
  const timestamp = Date.parse(nowValue) || Date.now();
  const delayMinutes = Math.min(24 * 60, 15 * (2 ** Math.min(7, Math.max(0, failureCount - 1))));
  return new Date(timestamp + delayMinutes * 60 * 1000).toISOString();
}

module.exports = {
  LOW_YIELD_INTERVAL_MS,
  LOW_YIELD_SAMPLE_MIN,
  VERY_LOW_YIELD_INTERVAL_MS,
  createUsCompanyDiscoverySourceHealthService,
  extractHttpStatus,
  retryAt,
  sourceAdaptiveIntervalMs
};

function sourceAdaptiveIntervalMs(source = {}, record = {}) {
  const isAdaptiveFeed = source.type === "rss"
    && (source.sourceTier === "tier2" || source.sourceStrength === "medium");
  if (!isAdaptiveFeed) return 0;
  const accepted = Math.max(0, Number(record?.acceptedEventCount || 0));
  const rejected = Math.max(0, Number(record?.rejectedEventCount || 0));
  const sample = accepted + rejected;
  if (sample < LOW_YIELD_SAMPLE_MIN) return 0;
  const yieldRatio = accepted / sample;
  if (yieldRatio < VERY_LOW_YIELD_RATIO) return VERY_LOW_YIELD_INTERVAL_MS;
  if (yieldRatio < LOW_YIELD_RATIO) return LOW_YIELD_INTERVAL_MS;
  return 0;
}
