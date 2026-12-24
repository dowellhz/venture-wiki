"use strict";

const { SEARCH_ENGINE_ERROR_CODES, classifySearchEngineError } = require("./search-engine-error.js");
const { buildEngineMetricsSnapshot } = require("./search-metrics-snapshot.js");

class SearchMetricsService {
  constructor({ engines = [], sampleCapacity = 256, now = () => Date.now() } = {}) {
    this.sampleCapacity = positiveInt(sampleCapacity, 256);
    this.now = now;
    this.engines = Object.fromEntries((engines || []).map(String).filter(Boolean).map((name) => [name, createEngineState()]));
  }

  async measure(engine, operation) {
    const state = this.engines[engine];
    if (!state) return operation();
    const startedAt = this.now();
    state.activeRequests += 1;
    try {
      const value = await operation();
      this.recordSuccess(state, value, startedAt);
      return value;
    } catch (error) {
      this.recordFailure(state, error, startedAt);
      throw error;
    } finally {
      state.activeRequests = Math.max(0, state.activeRequests - 1);
    }
  }

  recordAggregation(processedResults = [], finalResults = []) {
    for (const result of processedResults) this.incrementResultEngines(result, "retainedResults");
    for (const result of finalResults) this.incrementResultEngines(result, "finalContributions");
  }

  snapshot() {
    return {
      generatedAt: this.now(),
      sampleCapacity: this.sampleCapacity,
      engines: Object.fromEntries(Object.entries(this.engines).map(([name, state]) => [name, buildEngineMetricsSnapshot(state, { sampleCapacity: this.sampleCapacity })]))
    };
  }

  recordSuccess(state, value, startedAt) {
    const at = this.now();
    const recovered = state.lastOutcome === "failure";
    state.requests += 1;
    state.successes += 1;
    state.lastSuccessAt = at;
    if (recovered) state.lastRecoveryAt = at;
    state.lastOutcome = "success";
    const resultCount = Array.isArray(value?.results) ? value.results.length : 0;
    state.rawResults += resultCount;
    if (!resultCount) state.emptyResults += 1;
    pushBounded(state.latencies, Math.max(0, at - startedAt), this.sampleCapacity);
  }

  recordFailure(state, error, startedAt) {
    const at = this.now();
    const classified = error?.name === "AbortError" ? { code: SEARCH_ENGINE_ERROR_CODES.TIMEOUT } : classifySearchEngineError(error);
    state.requests += 1;
    state.lastFailureAt = at;
    state.lastOutcome = "failure";
    state.failureCodes[classified.code] = (state.failureCodes[classified.code] || 0) + 1;
    if (classified.code === SEARCH_ENGINE_ERROR_CODES.QUEUE_FULL) state.rejectedRequests += 1;
    if ([SEARCH_ENGINE_ERROR_CODES.CAPTCHA, SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED, SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED].includes(classified.code)) state.circuitBreaks += 1;
    pushBounded(state.latencies, Math.max(0, at - startedAt), this.sampleCapacity);
  }

  incrementResultEngines(result, field) {
    const names = new Set([...(result?.engines || []), result?.engine].map(String).filter(Boolean));
    for (const name of names) {
      if (this.engines[name]) this.engines[name][field] += 1;
    }
  }
}

function createEngineState() {
  return {
    requests: 0, successes: 0, emptyResults: 0, failureCodes: {}, latencies: [], rawResults: 0,
    retainedResults: 0, finalContributions: 0, activeRequests: 0, rejectedRequests: 0,
    circuitBreaks: 0, lastSuccessAt: 0, lastFailureAt: 0, lastRecoveryAt: 0, lastOutcome: ""
  };
}

function pushBounded(values, value, capacity) {
  if (values.length >= capacity) values.shift();
  values.push(value);
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createSearchMetricsService(options = {}) {
  return new SearchMetricsService(options);
}

module.exports = { SearchMetricsService, createSearchMetricsService, pushBounded };
