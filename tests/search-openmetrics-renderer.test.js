"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { renderSearchOpenMetrics } = require("../browser-search/search-openmetrics-renderer.js");

test("OpenMetrics renderer exports bounded engine and cache metrics", () => {
  const output = renderSearchOpenMetrics({
    engines: {
      'bing"test': {
        requests: 3, successes: 2, failures: 1, emptyResults: 1, activeRequests: 0,
        rejectedRequests: 1, circuitBreaks: 1, rawResults: 6, retainedResults: 4,
        finalContributions: 2, latencyMs: { p50: 10, p95: 30, p99: 30 },
        failureCodes: { rate_limited: 1 }, lastSuccessAt: 2000, lastFailureAt: 1000
      }
    },
    cache: { size: 2, hits: 4, misses: 3, evictions: 1 },
    runtime: {
      browserConnected: true,
      activeContexts: 1,
      queuedRequests: 2,
      fallbackCount: 3,
      primary: { browserConnected: true, activeContexts: 1 },
      fallback: { browserConnected: false, activeContexts: 0 }
    },
    search: { engines: { bing: { health: { status: "degraded", suspendedUntil: 5000 }, execution: { activeRequests: 1, queuedRequests: 3, rejectedRequests: 2 } } } }
  });
  assert.match(output, /chromium_search_engine_requests_total\{engine="bing\\"test"\} 3/);
  assert.match(output, /chromium_search_engine_latency_ms\{engine="bing\\"test",quantile="95"\} 30/);
  assert.match(output, /chromium_search_engine_failures_by_code_total\{engine="bing\\"test",code="rate_limited"\} 1/);
  assert.match(output, /chromium_search_engine_last_success_timestamp_seconds\{engine="bing\\"test"\} 2/);
  assert.match(output, /chromium_search_cache_hits_total 4/);
  assert.match(output, /chromium_search_browser_queued_requests 2/);
  assert.match(output, /chromium_search_browser_fallback_total 3/);
  assert.match(output, /chromium_search_browser_provider_connected\{provider="primary"\} 1/);
  assert.match(output, /chromium_search_browser_provider_connected\{provider="fallback"\} 0/);
  assert.match(output, /chromium_search_engine_health\{engine="bing",status="degraded"\} 1/);
  assert.match(output, /chromium_search_engine_execution_queued_requests\{engine="bing"\} 3/);
  assert.match(output, /# EOF\n$/);
});
