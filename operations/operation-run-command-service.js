"use strict";

const { Result } = require("../shared/result.js");
const { SOURCE } = require("./operation-run-adapters.js");
const { parseOperationRunId } = require("./operation-run-projection-service.js");

function createOperationRunCommandService({
  cancelJob = null,
  readJobStatus = null
} = {}) {
  async function cancelRun(id, context = {}) {
    const parsed = parseOperationRunId(id);
    if (!parsed || parsed.source !== SOURCE.JOB) {
      return Result.fail("该运行记录不支持终止", { statusCode: 400 });
    }
    if (typeof cancelJob !== "function" || typeof readJobStatus !== "function") {
      return Result.fail("任务终止或状态服务不可用", { statusCode: 503 });
    }
    try {
      const status = await readJobStatus({ jobId: parsed.nativeId });
      const admission = evaluateCancellationAdmission(status, id);
      if (admission) return admission;
      const result = await cancelJob({
        jobId: parsed.nativeId,
        actor: normalizeActor(context.actor)
      });
      if (!result || result.ok === false) {
        return Result.fail(result?.error || "任务终止失败", {
          statusCode: 409,
          operationId: id
        });
      }
      return Result.ok({
        operationId: id,
        cancelled: result.cancelled === true,
        alreadyFinished: result.alreadyFinished === true,
        state: result.alreadyFinished ? String(result.status || "completed") : "cancel_requested"
      });
    } catch (error) {
      return Result.fail(error, {
        statusCode: 503,
        operationId: id
      });
    }
  }

  return { cancelRun };
}

function evaluateCancellationAdmission(status = {}, operationId = "") {
  if (!status || status.ok === false || status.status === "missing") {
    return Result.fail(status?.error || "任务不存在或已过期", {
      statusCode: 404,
      operationId
    });
  }
  if (["completed", "failed", "cancelled"].includes(String(status.status || ""))) {
    return Result.ok({
      operationId,
      cancelled: status.status === "cancelled",
      alreadyFinished: true,
      state: status.status
    });
  }
  if (status.status !== "running") {
    return Result.fail("只有当前正在运行的任务可以终止", {
      statusCode: 409,
      operationId
    });
  }
  if (status.persisted === true) {
    return Result.fail("当前服务进程不持有该任务的执行控制权，请等待 Worker 恢复或租约结束", {
      statusCode: 409,
      operationId,
      retryable: false
    });
  }
  return null;
}

function normalizeActor(value) {
  const actor = String(value || "").trim().slice(0, 120);
  return actor || "系统管理员";
}

module.exports = {
  createOperationRunCommandService,
  evaluateCancellationAdmission
};
