"use strict";

const { isTerminalJobStatus } = require("./job-state-machine.js");

function stopIfExecutionOwnershipLost(job, persisted, nowMs = Date.now()) {
  if (job.checkpointPersistenceError) return job.checkpointPersistenceError;
  if (job.executionOwnershipLost) return job.executionOwnershipLost;
  if (!job.leaseId) return null;
  const conflictingOwner = persisted?.conflict && (
    persisted.leaseId !== job.leaseId || isTerminalJobStatus(persisted.status)
  );
  const expiry = Date.parse(persisted?.conflict ? persisted.leaseExpiresAt : job.leaseExpiresAt);
  if (!conflictingOwner && !(Number.isFinite(expiry) && expiry <= nowMs)) return null;
  const error = new Error("任务执行所有权已失效，停止后续工作");
  error.code = "JOB_EXECUTION_LEASE_LOST";
  job.executionOwnershipLost = error;
  job.controller?.abort(error);
  return error;
}

module.exports = { stopIfExecutionOwnershipLost };
