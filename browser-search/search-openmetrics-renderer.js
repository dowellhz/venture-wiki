"use strict";

function renderSearchOpenMetrics(snapshot = {}) {
  const lines = [
    "# HELP chromium_search_engine_requests_total Search requests dispatched to an engine.",
    "# TYPE chromium_search_engine_requests_total counter"
  ];
  for (const [engine, metrics] of Object.entries(snapshot.engines || {})) {
    const labels = `engine="${escapeLabel(engine)}"`;
    append(lines, "chromium_search_engine_requests_total", labels, metrics.requests);
    append(lines, "chromium_search_engine_successes_total", labels, metrics.successes);
    append(lines, "chromium_search_engine_failures_total", labels, metrics.failures);
    append(lines, "chromium_search_engine_empty_results_total", labels, metrics.emptyResults);
    append(lines, "chromium_search_engine_active_requests", labels, metrics.activeRequests);
    append(lines, "chromium_search_engine_rejected_requests_total", labels, metrics.rejectedRequests);
    append(lines, "chromium_search_engine_circuit_breaks_total", labels, metrics.circuitBreaks);
    append(lines, "chromium_search_engine_results_total", `${labels},stage="raw"`, metrics.rawResults);
    append(lines, "chromium_search_engine_results_total", `${labels},stage="retained"`, metrics.retainedResults);
    append(lines, "chromium_search_engine_results_total", `${labels},stage="final"`, metrics.finalContributions);
    for (const quantile of ["p50", "p95", "p99"]) {
      append(lines, "chromium_search_engine_latency_ms", `${labels},quantile="${quantile.slice(1)}"`, metrics.latencyMs?.[quantile]);
    }
    for (const [code, count] of Object.entries(metrics.failureCodes || {})) {
      append(lines, "chromium_search_engine_failures_by_code_total", `${labels},code="${escapeLabel(code)}"`, count);
    }
    appendTimestamp(lines, "chromium_search_engine_last_success_timestamp_seconds", labels, metrics.lastSuccessAt);
    appendTimestamp(lines, "chromium_search_engine_last_failure_timestamp_seconds", labels, metrics.lastFailureAt);
    appendTimestamp(lines, "chromium_search_engine_last_recovery_timestamp_seconds", labels, metrics.lastRecoveryAt);
  }
  appendCacheMetrics(lines, snapshot.cache);
  appendRuntimeMetrics(lines, snapshot.runtime);
  appendEngineRuntimeMetrics(lines, snapshot.search?.engines);
  lines.push("# EOF");
  return `${lines.join("\n")}\n`;
}

function appendCacheMetrics(lines, cache) {
  if (!cache) return;
  append(lines, "chromium_search_cache_entries", "", cache.size);
  append(lines, "chromium_search_cache_hits_total", "", cache.hits);
  append(lines, "chromium_search_cache_misses_total", "", cache.misses);
  append(lines, "chromium_search_cache_evictions_total", "", cache.evictions);
}

function appendRuntimeMetrics(lines, runtime) {
  if (!runtime) return;
  append(lines, "chromium_search_browser_connected", "", runtime.browserConnected ? 1 : 0);
  append(lines, "chromium_search_browser_active_contexts", "", runtime.activeContexts);
  append(lines, "chromium_search_browser_queued_requests", "", runtime.queuedRequests);
  append(lines, "chromium_search_browser_fallback_total", "", runtime.fallbackCount);
  for (const provider of ["primary", "fallback"]) {
    if (!runtime[provider]) continue;
    const labels = `provider="${provider}"`;
    append(lines, "chromium_search_browser_provider_connected", labels, runtime[provider].browserConnected ? 1 : 0);
    append(lines, "chromium_search_browser_provider_active_contexts", labels, runtime[provider].activeContexts);
  }
}

function appendEngineRuntimeMetrics(lines, engines = {}) {
  for (const [engine, status] of Object.entries(engines || {})) {
    const labels = `engine="${escapeLabel(engine)}"`;
    const health = status.health || {};
    append(lines, "chromium_search_engine_health", `${labels},status="${escapeLabel(health.status || "unknown")}"`, 1);
    appendTimestamp(lines, "chromium_search_engine_suspended_until_timestamp_seconds", labels, health.suspendedUntil);
    append(lines, "chromium_search_engine_execution_active_requests", labels, status.execution?.activeRequests);
    append(lines, "chromium_search_engine_execution_queued_requests", labels, status.execution?.queuedRequests);
    append(lines, "chromium_search_engine_execution_rejected_requests_total", labels, status.execution?.rejectedRequests);
  }
}

function appendTimestamp(lines, name, labels, milliseconds) {
  append(lines, name, labels, Number(milliseconds) > 0 ? Number(milliseconds) / 1000 : 0);
}

function append(lines, name, labels, value) {
  const number = Number(value);
  lines.push(`${name}${labels ? `{${labels}}` : ""} ${Number.isFinite(number) ? number : 0}`);
}

function escapeLabel(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

module.exports = { renderSearchOpenMetrics };
