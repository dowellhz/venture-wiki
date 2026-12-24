"use strict";

const { Result } = require("../shared/result.js");

function createFinancingReportSchedulerRuntime({
  getConfig,
  normalizeConfig,
  collectDueJobs,
  executeJob,
  beforeTick = async () => {},
  readLegacyState = async () => ({ lastRuns: {} }),
  writeLegacyState = async () => {},
  manifestService = null,
  dispatchService = null,
  durable = false,
  now = () => new Date(),
  pollMs = 30 * 60 * 1000,
  startupDelayMs = 10_000,
  heartbeatMs = 60_000,
  logger = null,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {}) {
  if (typeof getConfig !== "function") throw new TypeError("getConfig required");
  if (typeof normalizeConfig !== "function") throw new TypeError("normalizeConfig required");
  if (typeof collectDueJobs !== "function") throw new TypeError("collectDueJobs required");
  if (typeof executeJob !== "function" && !dispatchService) throw new TypeError("executeJob required");
  if (typeof beforeTick !== "function") throw new TypeError("beforeTick required");
  if (manifestService && dispatchService) throw new TypeError("report scheduler accepts one durable coordinator");
  if (durable && !manifestService && !dispatchService) {
    throw new TypeError("durable report scheduler requires manifestService or dispatchService");
  }
  if (dispatchService) assertDispatchService(dispatchService);

  let running = false;
  let stopping = false;
  let intervalTimer = null;
  let startupTimer = null;
  let activeController = null;
  const closeWaiters = [];

  async function start() {
    stopping = false;
    startupTimer = setTimeoutFn(() => tick("startup").catch(reportFailure), startupDelayMs);
    startupTimer?.unref?.();
    intervalTimer = setIntervalFn(() => tick("interval").catch(reportFailure), pollMs);
    logger?.info?.(`scheduler started durable=${durable}`);
  }

  async function tick(_reason = "manual") {
    if (running || stopping) return Result.ok({ skipped: true, reason: running ? "running" : "stopping" });
    running = true;
    try {
      await beforeTick();
      const config = normalizeConfig(getConfig());
      if (config.enabled !== "1") return Result.ok({ skipped: true, reason: "disabled" });
      const legacyState = await readLegacyState();
      const date = now();
      const candidates = collectDueJobs(config, { lastRuns: {} }, date);
      const durableState = durable
        ? await durableStateReader().readScheduleState(candidates.map((job) => job.key))
        : { lastRuns: {} };
      const state = mergeScheduleState(legacyState, durableState);
      const jobs = collectDueJobs(config, state, date);
      const outcomes = [];
      for (const job of jobs) {
        if (stopping) break;
        outcomes.push(await executeScheduledJob(job, state));
      }
      return Result.ok({ skipped: false, jobs: outcomes });
    } catch (error) {
      reportFailure(error);
      return Result.fail(error);
    } finally {
      running = false;
      activeController = null;
      while (closeWaiters.length) closeWaiters.shift()();
    }
  }

  async function executeScheduledJob(job, state) {
    if (dispatchService) return dispatchScheduledJob(job);
    const startedAt = now().toISOString();
    let leaseToken = "";
    let heartbeatTimer = null;
    activeController = new AbortController();
    if (durable) {
      const claimed = await manifestService.claim(job);
      if (!claimed.ok) throw new Error(claimed.error);
      if (!claimed.claimed) {
        logger?.info?.(`schedule skipped key=${job.key} owner=${claimed.reason}`);
        return { key: job.key, status: "skipped", reason: claimed.reason };
      }
      leaseToken = claimed.leaseToken;
      heartbeatTimer = setIntervalFn(() => renewLease(job, leaseToken, activeController), heartbeatMs);
      heartbeatTimer?.unref?.();
    }
    logger?.info?.(`schedule start kind=${job.kind} key=${job.key} window=${job.from}..${job.to}`);
    try {
      const checkpoint = await executeJob(job, { signal: activeController.signal }) || {};
      if (durable) {
        const completed = await manifestService.complete(job.key, leaseToken, checkpoint);
        if (!completed.ok) throw new Error(completed.error);
      } else {
        state.lastRuns ||= {};
        state.lastRuns[job.key] = completedState(job, startedAt, now().toISOString());
        await writeLegacyState(state);
      }
      logger?.info?.(`schedule completed kind=${job.kind} key=${job.key}`);
      return { key: job.key, status: "completed" };
    } catch (error) {
      if (durable) {
        const failed = await manifestService.fail(job.key, leaseToken, error, retainedCheckpoint(job));
        if (!failed.ok) logger?.error?.(`schedule failure retention rejected key=${job.key}: ${failed.error}`);
      } else {
        state.lastRuns ||= {};
        state.lastRuns[job.key] = failedState(job, startedAt, now().toISOString(), error);
        await writeLegacyState(state);
      }
      logger?.error?.(`schedule failed kind=${job.kind} key=${job.key}: ${error.message || String(error)}`);
      return { key: job.key, status: "failed", error: error.message || String(error) };
    } finally {
      if (heartbeatTimer) clearIntervalFn(heartbeatTimer);
      activeController = null;
    }
  }

  async function dispatchScheduledJob(job) {
    logger?.info?.(`schedule dispatch kind=${job.kind} key=${job.key} window=${job.from}..${job.to}`);
    const dispatched = await dispatchService.dispatch(job);
    if (dispatched?.ok === false) {
      logger?.error?.(`schedule dispatch failed kind=${job.kind} key=${job.key}: ${dispatched.error || "unknown"}`);
      return { key: job.key, status: "failed", error: dispatched.error || "dispatch failed" };
    }
    const status = dispatched?.duplicate ? "already_queued" : "queued";
    logger?.info?.(`schedule dispatched kind=${job.kind} key=${job.key} jobId=${dispatched?.jobId || ""}`);
    return { key: job.key, jobId: dispatched?.jobId || "", status };
  }

  function durableStateReader() {
    return dispatchService || manifestService;
  }

  async function renewLease(job, leaseToken, controller) {
    const renewed = await manifestService.renew(job.key, leaseToken);
    if (renewed.ok) return;
    logger?.error?.(`schedule lease lost key=${job.key}: ${renewed.error}`);
    controller.abort(new Error(renewed.error));
  }

  async function close(reason = "shutdown") {
    stopping = true;
    if (startupTimer) clearTimeoutFn(startupTimer);
    if (intervalTimer) clearIntervalFn(intervalTimer);
    activeController?.abort(new Error(reason));
    if (running) await new Promise((resolve) => closeWaiters.push(resolve));
    logger?.info?.("scheduler stopped");
  }

  function reportFailure(error) {
    logger?.error?.(error?.stack || error?.message || String(error));
  }

  return Object.freeze({ close, start, tick });
}

function mergeScheduleState(legacy = {}, durable = {}) {
  return {
    ...legacy,
    lastRuns: {
      ...(legacy?.lastRuns || {}),
      ...(durable?.lastRuns || {})
    }
  };
}

function completedState(job, startedAt, finishedAt) {
  return { kind: job.kind, variant: job.variant || "", from: job.from, to: job.to, title: job.title, status: "completed", startedAt, finishedAt };
}

function failedState(job, startedAt, finishedAt, error) {
  return { ...completedState(job, startedAt, finishedAt), status: "failed", error: error?.message || String(error) };
}

function retainedCheckpoint(job) {
  return { kind: job.kind, variant: job.variant || "", from: job.from, to: job.to, title: job.title };
}

module.exports = { createFinancingReportSchedulerRuntime, mergeScheduleState };

function assertDispatchService(service) {
  for (const method of ["dispatch", "readScheduleState"]) {
    if (typeof service?.[method] !== "function") {
      throw new TypeError(`report schedule dispatchService requires ${method}`);
    }
  }
}
