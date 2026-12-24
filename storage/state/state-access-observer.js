const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { createLogger } = require("../../shared/logger.js");
const { statSync } = require("node:fs");

const stateAccessLogger = createLogger({ name: "state-access" });

function createStateAccessObserver({
  enabled = getRuntimeEnvValue("WIKI_STATE_ACCESS_TRACE") === "1",
  includeStack = getRuntimeEnvValue("WIKI_STATE_ACCESS_TRACE_STACK") === "1",
  logger = (message) => stateAccessLogger.error(message)
} = {}) {
  function observeAccess(event = {}) {
    if (!enabled) return;
    const payload = {
      type: "state.access",
      at: new Date().toISOString(),
      operation: event.operation || "",
      backend: event.backend || "",
      durationMs: Number(event.durationMs || 0),
      bytes: Number(event.bytes || 0),
      counts: normalizeCounts(event.counts),
      reason: event.reason || ""
    };
    if (includeStack) payload.stack = captureStack();
    logger(JSON.stringify(payload));
  }

  return { observeAccess };
}

function measureStateAccess({ observer, operation, backend, start, state = null, stateFile = "", reason = "" }) {
  observer?.observeAccess?.({
    operation,
    backend,
    durationMs: Date.now() - start,
    bytes: estimateStateBytes(state, stateFile),
    counts: stateCounts(state),
    reason
  });
}

function stateCounts(state = {}) {
  return {
    entries: Array.isArray(state?.entries) ? state.entries.length : 0,
    drafts: Array.isArray(state?.drafts) ? state.drafts.length : 0,
    sources: Array.isArray(state?.sources) ? state.sources.length : 0,
    pipeline: Array.isArray(state?.pipeline) ? state.pipeline.length : 0,
    jobs: Array.isArray(state?.jobs) ? state.jobs.length : 0
  };
}

function estimateStateBytes(state, stateFile = "") {
  if (stateFile) {
    try {
      return statSync(stateFile).size;
    } catch {}
  }
  if (!state) return 0;
  try {
    return Buffer.byteLength(JSON.stringify(state));
  } catch {
    return 0;
  }
}

function normalizeCounts(counts = {}) {
  return {
    entries: Number(counts.entries || 0),
    drafts: Number(counts.drafts || 0),
    sources: Number(counts.sources || 0),
    pipeline: Number(counts.pipeline || 0),
    jobs: Number(counts.jobs || 0)
  };
}

function captureStack() {
  const stack = new Error().stack || "";
  return stack
    .split("\n")
    .slice(3, 10)
    .map((line) => line.trim());
}

module.exports = {
  createStateAccessObserver,
  measureStateAccess,
  stateCounts,
  estimateStateBytes
};
