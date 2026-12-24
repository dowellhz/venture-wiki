"use strict";

const { SEARCH_ENGINE_ERROR_CODES } = require("./search-engine-error.js");

const ENGINE_HEALTH_STATES = Object.freeze({
  HEALTHY: "healthy",
  DEGRADED: "degraded",
  SUSPENDED: "suspended",
  PROBING: "probing"
});

function createInitialEngineHealthState(now = Date.now()) {
  return {
    status: ENGINE_HEALTH_STATES.HEALTHY,
    consecutiveFailures: 0,
    suspendedUntil: 0,
    lastFailureCode: "",
    lastFailureAt: 0,
    lastSuccessAt: Number(now) || 0
  };
}

function transitionEngineHealth(state, event, { now = Date.now(), failureThreshold = 2, suspendMs = 60000, suspensionEnabled = true } = {}) {
  const current = { ...createInitialEngineHealthState(now), ...(state || {}) };
  const at = Number(now) || 0;
  if (event?.type === "probe_due" && current.status === ENGINE_HEALTH_STATES.SUSPENDED && at >= current.suspendedUntil) {
    return { ...current, status: ENGINE_HEALTH_STATES.PROBING };
  }
  if (event?.type === "success") {
    return { ...current, status: ENGINE_HEALTH_STATES.HEALTHY, consecutiveFailures: 0, suspendedUntil: 0, lastSuccessAt: at };
  }
  if (event?.type !== "failure" || event.error?.affectsHealth === false) return current;
  const failures = current.consecutiveFailures + 1;
  const code = String(event.error?.code || SEARCH_ENGINE_ERROR_CODES.NETWORK_ERROR);
  const immediate = [
    SEARCH_ENGINE_ERROR_CODES.CAPTCHA,
    SEARCH_ENGINE_ERROR_CODES.RATE_LIMITED,
    SEARCH_ENGINE_ERROR_CODES.ACCESS_DENIED
  ].includes(code);
  const suspended = suspensionEnabled && (immediate || failures >= Math.max(1, Number(failureThreshold) || 2));
  return {
    ...current,
    status: suspended ? ENGINE_HEALTH_STATES.SUSPENDED : ENGINE_HEALTH_STATES.DEGRADED,
    consecutiveFailures: failures,
    suspendedUntil: suspended ? at + Math.max(0, Number(suspendMs) || 0) : 0,
    lastFailureCode: code,
    lastFailureAt: at
  };
}

module.exports = { ENGINE_HEALTH_STATES, createInitialEngineHealthState, transitionEngineHealth };
