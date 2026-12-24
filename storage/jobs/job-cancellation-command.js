"use strict";

const { Result } = require("../../shared/result.js");
const { transitionJobRecord } = require("./job-state-machine.js");

function buildJobCancellation(job, { message = "任务已取消", now, expectedStatuses = ["queued", "running"] } = {}) {
  if (!job?.id || !["queued", "running"].includes(job.status) || !expectedStatuses.includes(job.status)) {
    return Result.fail("任务当前状态不允许取消", { code: "CANCELLATION_STATE_CHANGED" });
  }
  const event = { stage: "cancelled", status: "cancelled", message, updatedAt: now };
  return transitionJobRecord(job, {
    status: "cancelled", error: message, completedAt: now, updatedAt: now,
    progress: { ...(job.progress || {}), ...event },
    progressEvents: [...(job.progressEvents || []), event].slice(-20)
  });
}

module.exports = { buildJobCancellation };
