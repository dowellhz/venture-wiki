"use strict";

const { randomUUID } = require("node:crypto");
const { decideScanExecution } = require("./financing-radar-scan-recovery-policy.js");
const { decideScanRetry } = require("./financing-radar-scan-retry-policy.js");
const { Result } = require("../shared/result.js");

const FINANCING_RADAR_SCAN_JOB = "financing-radar-scan";

function scanRunIdentity(job) {
  return {
    id: `financing_radar_run:${job.id}`,
    executionAttempt: job.checkpoint?.scanExecution?.attempts || 0
  };
}

function createFinancingRadarScanJobService({
  jobStore,
  id = () => `job_financing_radar_scan_${Date.now().toString(36)}`,
  now = () => new Date().toISOString(),
  leaseDurationMs = 2 * 60 * 60 * 1000
} = {}) {
  async function enqueue(payload = {}) {
    if (!hasCapabilities(jobStore, ["enqueueRadarScanJob"])) return Result.fail("融资雷达原子扫描队列不可用", {
      code: "RADAR_SCAN_QUEUE_UNAVAILABLE", retryable: false
    });
    const timestamp = now();
    const queued = await jobStore.enqueueRadarScanJob({
      id: id(),
      type: FINANCING_RADAR_SCAN_JOB,
      status: "queued",
      payload: { actor: payload.actor || "融资雷达管理", reason: payload.reason || "manual" },
      checkpoint: { step: "queued", retryCount: 0 },
      progress: { stage: "queued", status: "queued", message: "等待融资雷达 worker 执行。", updatedAt: timestamp },
      createdAt: timestamp,
      updatedAt: timestamp,
      version: 0
    });
    if (!queued?.ok || !queued.job?.id) return queued?.ok === false ? queued
      : Result.fail("扫描任务写入未确认", { code: "RADAR_SCAN_QUEUE_UNAVAILABLE" });
    return Result.ok({ accepted: true, duplicate: queued.duplicate === true, jobId: queued.job.id, status: queued.job.status });
  }

  async function consumeOne(runScan) {
    if (!hasCapabilities(jobStore, ["claimRadarScanJob", "finalizeJob"])) return null;
    const leaseId = randomUUID();
    const claim = await jobStore.claimRadarScanJob({ leaseId, leaseDurationMs, decideExecution: decideScanExecution });
    if (!claim?.ok) throw Object.assign(new Error(claim?.error || "扫描领取未确认"), { code: claim?.code || "RADAR_SCAN_CLAIM_UNCONFIRMED" });
    if (!claim.claimed) return claim.exhausted ? claim.job : null;
    const claimed = claim.job;
    try {
      const result = await runScan(claimed);
      if (result?.ok === false) throw Object.assign(new Error(result.error || "扫描执行失败"), { code: result.code, result });
      const finalized = await jobStore.finalizeJob({
        ...claimed,
        status: "completed",
        result,
        outcome: "completed",
        completedAt: now(),
        updatedAt: now(),
        leaseId
      });
      if (!finalized || finalized.conflict || finalized.id !== claimed.id || finalized.status !== "completed") {
        throw Object.assign(new Error("扫描终结写入未确认"), { code: "RADAR_SCAN_FINALIZE_UNCONFIRMED" });
      }
      return finalized;
    } catch (error) {
      if (typeof jobStore.deferRadarScanJob === "function") {
        const deferred = await jobStore.deferRadarScanJob({ jobId: claimed.id, leaseId }, {
          code: error.code || "RADAR_SCAN_EXECUTION_FAILED", error: error.message || String(error), result: error.result
        }, { decideRetry: decideScanRetry });
        if (!deferred?.ok) throw Object.assign(new Error(deferred?.error || "扫描等待写入未确认"), {
          code: deferred?.code || "RADAR_SCAN_DEFER_UNCONFIRMED"
        });
        if (deferred.deferred) {
          if (deferred.job?.id !== claimed.id || deferred.job.status !== "queued") throw new Error("扫描等待状态未确认");
          return deferred.job;
        }
        if (deferred.stopReason) {
          error.result = { ...(error.result || {}), retryStopReason: deferred.stopReason };
          error.message = `${error.message || "扫描执行失败"}；${deferred.stopReason}`;
        }
      }
      await jobStore.finalizeJob({
        ...claimed,
        status: "failed",
        result: error.result || claimed.result,
        error: error?.message || String(error),
        outcome: "failed",
        completedAt: now(),
        updatedAt: now(),
        leaseId
      });
      throw error;
    }
  }

  return { consumeOne, enqueue };
}

function hasCapabilities(value, methods) {
  return methods.every((method) => typeof value?.[method] === "function");
}

module.exports = { FINANCING_RADAR_SCAN_JOB, createFinancingRadarScanJobService, scanRunIdentity };
