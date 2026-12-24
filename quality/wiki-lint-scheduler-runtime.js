"use strict";

const {
  shouldScheduleIntervalAfterRun,
  shouldRetryAfterRunFailure
} = require("./wiki-lint-worker-schedule.js");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createWikiLintSchedulerRuntime({
  getRuntime,
  readConfig,
  appendAuditEvent = async () => {},
  logger = console,
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  if (typeof getRuntime !== "function") throw new Error("getRuntime is required");
  if (typeof readConfig !== "function") throw new Error("readConfig is required");
  let running = false;
  let stopping = false;
  let retryTimer = null;
  let intervalTimer = null;
  let activeRun = Promise.resolve();
  const auditRecorder = createAuditRecorder(appendAuditEvent);

  async function start() {
    const config = await readConfig();
    stopping = false;
    logger.info?.(`started; interval=${config.intervalMs}ms`);
    logger.info?.(`startup-schedule enabled=${config.runOnStart ? 1 : 0} delay=${config.startDelayMs}ms`);
    if (config.runOnStart) scheduleTimer("startup", config.startDelayMs, () => runOnce("startup"));
    else scheduleNextInterval("startup-disabled", config);
  }

  async function runOnce(reason) {
    if (running || stopping) {
      logger.info?.(`skip reason=${reason} running=${running ? 1 : 0} stopping=${stopping ? 1 : 0}`);
      return { skipped: true, reason: running ? "running" : "stopping" };
    }
    running = true;
    activeRun = execute(reason);
    try {
      return await activeRun;
    } finally {
      running = false;
      activeRun = Promise.resolve();
    }
  }

  async function execute(reason) {
    let config = null;
    try {
      config = await readConfig();
      logger.info?.(`run-start reason=${reason}`);
      if (!config.enabled) {
        logger.info?.(`skip reason=${reason} disabled`);
        scheduleAfterRun({ disabled: true }, "disabled", config);
        return { skipped: true, reason: "disabled" };
      }
      const { wikiLintService, wikiLintIdleGate } = await getRuntime();
      const idle = await wikiLintIdleGate.checkIdle();
      if (!idle.idle) {
        logger.info?.(`defer reason=${reason} busy=${idle.reason} activeJobs=${idle.activeJobs?.length || 0} batchPending=${idle.batch?.pending || 0} batchRunning=${idle.batch?.running || 0}`);
        scheduleRetry("busy", idle.reason || "busy", config.busyRetryMs);
        return { skipped: true, reason: "busy" };
      }
      clearRetry();
      const result = await wikiLintService.runLint({
        actor: config.actor || "Wiki 健康清洗后台",
        autoApply: true,
        force: true,
        ...(config.remediate === undefined ? {} : { remediate: config.remediate }),
        ...(config.remediationAutoApply === undefined ? {} : { remediationAutoApply: config.remediationAutoApply }),
        reason
      });
      logResult(result, reason);
      scheduleAfterRun(result.skipped ? { skipped: true } : { completed: true }, result.skipped ? "skipped" : "completed", config);
      return result;
    } catch (error) {
      await reportFailure(error, config || { failureRetryMs: 60_000 });
      return Result.fail(error, {
        code: "WIKI_LINT_SCHEDULED_RUN_FAILED",
        retryable: shouldRetryAfterRunFailure(error)
      });
    }
  }

  function logResult(result, reason) {
    const remediation = result.summary?.remediation || {};
    logger.info?.(`${result.skipped ? "skipped" : "completed"} reason=${result.reason || reason} open=${result.health?.open ?? 0} deterministicAuto=${result.summary?.autoApplySucceeded ?? 0} remediationAuto=${remediation.autoApplied ?? 0} patchGenerated=${remediation.patchGenerated ?? 0} qualityPassed=${remediation.qualityPassed ?? 0} failed=${remediation.failed ?? 0}`);
  }

  async function reportFailure(error, config) {
    const message = error?.message || String(error);
    logger.error?.(`failed: ${message}`, error);
    if (shouldRetryAfterRunFailure(error)) scheduleRetry("failure", message, config.failureRetryMs);
    await auditRecorder.record("wiki.lint.worker.failure", {
      actor: config.actor || "Wiki 健康清洗后台",
      reason: message
    }).catch(() => {});
  }

  function scheduleAfterRun(result, reason, config) {
    if (shouldScheduleIntervalAfterRun(result)) scheduleNextInterval(reason, config);
  }

  function scheduleNextInterval(reason, config) {
    if (stopping) return;
    clearInterval();
    logger.info?.(`interval-schedule reason=${reason} delay=${config.intervalMs}ms`);
    scheduleTimer("interval", config.intervalMs, () => runOnce("interval"));
  }

  function scheduleRetry(kind, reason, delayMs) {
    if (stopping || retryTimer) return;
    logger.info?.(`retry-schedule reason=${kind} delay=${delayMs}ms detail=${reason}`);
    retryTimer = setTimer(() => {
      retryTimer = null;
      runOnce(`${kind}-retry`);
    }, delayMs);
  }

  function scheduleTimer(kind, delayMs, callback) {
    const timer = setTimer(() => {
      if (kind === "interval") intervalTimer = null;
      else retryTimer = null;
      callback();
    }, delayMs);
    if (kind === "interval") intervalTimer = timer;
    else retryTimer = timer;
  }

  function clearRetry() {
    if (!retryTimer) return;
    clearTimer(retryTimer);
    retryTimer = null;
  }

  function clearInterval() {
    if (!intervalTimer) return;
    clearTimer(intervalTimer);
    intervalTimer = null;
  }

  async function close() {
    stopping = true;
    clearRetry();
    clearInterval();
    await activeRun;
  }

  return { start, runOnce, close };
}

module.exports = { createWikiLintSchedulerRuntime };
