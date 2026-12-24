"use strict";

const {
  SEARCH_ENGINE_ERROR_CODES,
  classifySearchEngineError,
  createSuspendedSearchError
} = require("./search-engine-error.js");
const {
  ENGINE_HEALTH_STATES,
  createInitialEngineHealthState,
  transitionEngineHealth
} = require("./search-engine-health-state-machine.js");

const DEFAULT_SUSPEND_MS = Object.freeze({
  [SEARCH_ENGINE_ERROR_CODES.TIMEOUT]: 30000,
  [SEARCH_ENGINE_ERROR_CODES.CAPTCHA]: 3600000,
  [SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED]: 180000,
  [SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED]: 180000,
  [SEARCH_ENGINE_ERROR_CODES.PARSE_FAILED]: 300000,
  [SEARCH_ENGINE_ERROR_CODES.NETWORK_ERROR]: 30000
});

class SearchEngineCircuitBreaker {
  constructor({ engine, enabled = true, failureThreshold = 2, suspendMs = {}, now = () => Date.now(), logger = null } = {}) {
    if (!engine) throw new TypeError("engine is required");
    this.engine = String(engine);
    this.enabled = enabled !== false;
    this.failureThreshold = positiveInt(failureThreshold, 2);
    this.suspendMs = { ...DEFAULT_SUSPEND_MS, ...(suspendMs || {}) };
    this.now = now;
    this.logger = logger;
    this.state = createInitialEngineHealthState(this.now());
    this.probeInFlight = false;
  }

  async execute(operation) {
    if (typeof operation !== "function") throw new TypeError("operation is required");
    this.refresh();
    if (this.state.status === ENGINE_HEALTH_STATES.SUSPENDED || (this.state.status === ENGINE_HEALTH_STATES.PROBING && this.probeInFlight)) {
      throw createSuspendedSearchError(this.engine, this.state.suspendedUntil || this.now());
    }
    const probing = this.state.status === ENGINE_HEALTH_STATES.PROBING;
    if (probing) this.probeInFlight = true;
    try {
      const value = await operation();
      this.state = transitionEngineHealth(this.state, { type: "success" }, { now: this.now(), failureThreshold: this.failureThreshold });
      return value;
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      const classified = classifySearchEngineError(error, { engine: this.engine });
      const duration = this.suspendMs[classified.code] ?? 60000;
      this.state = transitionEngineHealth(this.state, { type: "failure", error: classified }, {
        now: this.now(),
        failureThreshold: this.failureThreshold,
        suspendMs: duration,
        suspensionEnabled: this.enabled
      });
      if (this.state.status === ENGINE_HEALTH_STATES.SUSPENDED) {
        this.logger?.warn?.("Search engine suspended", { engine: this.engine, code: classified.code, suspendedUntil: this.state.suspendedUntil });
      }
      throw classified;
    } finally {
      if (probing) this.probeInFlight = false;
    }
  }

  async probe(operation) {
    this.refresh();
    if (this.probeInFlight) throw createSuspendedSearchError(this.engine, this.state.suspendedUntil || this.now());
    this.state = { ...this.state, status: ENGINE_HEALTH_STATES.PROBING, suspendedUntil: 0 };
    return this.execute(operation);
  }

  refresh() {
    this.state = transitionEngineHealth(this.state, { type: "probe_due" }, { now: this.now(), failureThreshold: this.failureThreshold });
    return this.state;
  }

  status() {
    this.refresh();
    return { ...this.state, automaticSuspensionEnabled: this.enabled, probeInFlight: this.probeInFlight };
  }
}

function createSearchEngineCircuitBreaker(options = {}) {
  return new SearchEngineCircuitBreaker(options);
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = { DEFAULT_SUSPEND_MS, SearchEngineCircuitBreaker, createSearchEngineCircuitBreaker };
