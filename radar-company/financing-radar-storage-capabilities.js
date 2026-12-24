"use strict";

function localRadarWriteError(operation) {
  return Object.assign(new Error("本地中文雷达仅支持只读查看；自动处理和修改需要 Postgres 原子存储"), {
    code: "RADAR_LOCAL_READ_ONLY", operation, retryable: false
  });
}

function assertFinancingRadarWorkerStorage(store) {
  if (!store?.isEnabled?.()) throw localRadarWriteError("worker");
  for (const capability of ["readFinancingRadarState", "writeFinancingRadarScan", "patchFinancingRadarCandidate",
    "commitFinancingRadarMutation", "readRadarModelBudget", "writeRadarModelBudget", "claimRadarScanJob", "enqueueRadarScanJob",
    "readFinancingRadarDrafts", "archiveDraftRecord", "listExpiredDraftRadarCandidates"]) {
    if (typeof store[capability] !== "function") throw Object.assign(new Error(`雷达缺少原子存储能力 ${capability}`), {
      code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability, retryable: false
    });
  }
}

module.exports = { localRadarWriteError, assertFinancingRadarWorkerStorage };
