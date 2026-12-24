"use strict";
const { isDeepStrictEqual } = require("node:util");
const { Result } = require("../../shared/result.js");

function planMaterialIndexState(previous, requested, executionLease) {
  const next = { ...requested, executionLeaseId: executionLease.leaseId };
  const sameExecution = previous?.jobId === executionLease.jobId
    && previous?.executionLeaseId === executionLease.leaseId;
  if (sameExecution && ["succeeded", "failed", "skipped"].includes(previous.status)) {
    if (isDeepStrictEqual(previous, next)) return Result.ok({ state: previous, replayed: true });
    return Result.fail("本次索引执行已结束，不能覆盖完成状态", { code: "INDEX_STATE_TERMINAL" });
  }
  return Result.ok({ state: next, replayed: false });
}
module.exports = { planMaterialIndexState };
