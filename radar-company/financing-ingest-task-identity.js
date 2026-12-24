"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { candidateKey } = require("./auto-ingest-candidate-utils.js");

function resolveFinancingIngestTaskIdentity(candidate = {}) {
  const existing = candidate.autoIngestTaskId;
  if (existing !== undefined && existing !== null && existing !== "") {
    if (typeof existing !== "string" || !/^financing-radar:v1:[a-f0-9]{64}$/.test(existing)) {
      return Result.fail("雷达业务任务身份无效，需要核对历史记录，不能自动重置", {
        code: "RADAR_TASK_IDENTITY_INVALID", retryable: false
      });
    }
    return Result.ok({ taskId: existing });
  }
  const key = candidate.storageKey || candidate.id || candidateKey(candidate);
  if (typeof key !== "string" || !key.trim() || !(candidate.storageKey || candidate.companyName || candidate.id)) {
    return Result.fail("候选缺少稳定身份，不能创建雷达业务任务", {
      code: "RADAR_TASK_IDENTITY_MISSING", retryable: false
    });
  }
  return Result.ok({ taskId: `financing-radar:v1:${createHash("sha256").update(key).digest("hex")}` });
}

module.exports = { resolveFinancingIngestTaskIdentity };
