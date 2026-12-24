"use strict";

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_POLL_MS = 10 * 60 * 1000;
const DEFAULT_START_DELAY_MS = 30 * 1000;

function createPersonDuplicateJudgeSchedulerRuntime({
  workerService,
  readScheduleState,
  readConfig,
  appendAuditEvent = async () => {},
  logger = null,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval
} = {}) {
  if (typeof workerService?.runOnce !== "function") throw new Error("person duplicate worker service required");
  if (typeof readScheduleState !== "function") throw new Error("person duplicate schedule state reader required");
  if (typeof readConfig !== "function") throw new Error("person duplicate config reader required");
  let stopping = false;
  let running = false;
  let startTimer = null;
  let pollTimer = null;
  let closePromise = null;
  let resolveClose = null;

  async function start() {
    const config = normalizeConfig(await readConfig());
    if (startTimer || pollTimer || stopping) return false;
    startTimer = setTimeoutImpl(() => {
      startTimer = null;
      runIfDue("startup").catch(reportFailure);
    }, config.startDelayMs);
    startTimer?.unref?.();
    pollTimer = setIntervalImpl(() => runIfDue("interval").catch(reportFailure), config.pollMs);
    pollTimer?.unref?.();
    logger?.info?.(`person duplicate scheduler started; poll=${config.pollMs}ms`);
    return true;
  }

  async function runIfDue(reason = "interval", { force = false } = {}) {
    if (running || stopping) return { ok: true, skipped: true, reason: stopping ? "stopping" : "running" };
    running = true;
    try {
      const config = normalizeConfig(await readConfig());
      if (!force && !config.enabled) return skipped("disabled");
      const state = await readScheduleState();
      const lastRunAt = Date.parse(state?.lastRunAt || "") || 0;
      if (!force && reason === "startup" && !config.runOnStart && !lastRunAt) {
        return skipped("startup_disabled");
      }
      if (!force && lastRunAt && Number(now()) - lastRunAt < config.intervalMs) {
        return skipped("not_due");
      }
      const result = await workerService.runOnce(reason, { ...config, enabled: true });
      logger?.info?.(`person duplicate scheduler completed; reason=${reason}; pairs=${result?.candidatePairs || 0}`);
      return result;
    } finally {
      running = false;
      if (stopping) resolveClose?.();
    }
  }

  async function close() {
    stopping = true;
    if (startTimer) clearTimeoutImpl(startTimer);
    if (pollTimer) clearIntervalImpl(pollTimer);
    startTimer = null;
    pollTimer = null;
    if (!running) return;
    if (!closePromise) closePromise = new Promise((resolve) => { resolveClose = resolve; });
    await closePromise;
  }

  async function reportFailure(error) {
    logger?.error?.("person duplicate scheduler failed", error?.stack || error?.message || error);
    await appendAuditEvent("person.duplicate_judge_worker.failure", {
      actor: "person-duplicate-judge-worker",
      reason: error?.message || String(error)
    }).catch(() => {});
  }

  return Object.freeze({ close, runIfDue, start });
}

function normalizeConfig(value = {}) {
  return Object.freeze({
    enabled: value.enabled !== false,
    runOnStart: value.runOnStart !== false,
    intervalMs: positiveInt(value.intervalMs, DEFAULT_INTERVAL_MS),
    pollMs: positiveInt(value.pollMs, DEFAULT_POLL_MS),
    startDelayMs: positiveInt(value.startDelayMs, DEFAULT_START_DELAY_MS),
    maxPairs: positiveInt(value.maxPairs, 50),
    storeResultLimit: positiveInt(value.storeResultLimit, 100),
    autoApplyEnabled: value.autoApplyEnabled === true,
    autoApplyThreshold: threshold(value.autoApplyThreshold, 0.9)
  });
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function threshold(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

function skipped(reason) {
  return { ok: true, skipped: true, reason };
}

module.exports = {
  createPersonDuplicateJudgeSchedulerRuntime,
  normalizePersonDuplicateJudgeSchedulerConfig: normalizeConfig
};
