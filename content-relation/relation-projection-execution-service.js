"use strict";
const { Result } = require("../shared/result.js");

function createRelationProjectionExecutionService({ repository, prepareContext,
  scheduleInterval = setInterval, cancelInterval = clearInterval } = {}) {
  async function run(task, operation) {
    const relationExecution = { taskId: task.id, executionId: task.data?.executionId };
    if (!relationExecution.executionId || typeof repository?.renewProjectionTask !== "function") {
      return Result.fail("关系投影缺少可续租执行身份", { code: "RELATION_PROJECTION_EXECUTION_CONFLICT" });
    }
    const initial = await repository.renewProjectionTask(task.id, relationExecution);
    if (initial?.ok !== true) return initial || lost();
    const controller = new AbortController();
    let renewal = null;
    const renew = () => {
      if (renewal || controller.signal.aborted) return renewal;
      renewal = (async () => {
        try {
          const result = await repository.renewProjectionTask(task.id, relationExecution);
          if (result?.ok !== true) controller.abort(new Error(result?.error || "关系投影续租失败"));
        } catch (error) {
          controller.abort(error);
        } finally { renewal = null; }
      })();
      return renewal;
    };
    const timer = scheduleInterval(renew, 30_000);
    timer?.unref?.();
    try {
      const context = { relationExecution, signal: controller.signal };
      const prepared = prepareContext ? await prepareContext(task, context) : Result.ok({ context });
      if (prepared?.ok !== true) return prepared || lost();
      controller.signal.throwIfAborted();
      const result = await operation(prepared.context);
      if (renewal) await renewal;
      return controller.signal.aborted ? lost() : result;
    } finally {
      cancelInterval(timer);
      if (renewal) await renewal;
    }
  }
  return { run };
}
function lost() {
  return Result.fail("关系投影执行已失去租约，保留已有产物等待接管", {
    code: "RELATION_PROJECTION_EXECUTION_CONFLICT", conflict: true, retryable: false
  });
}
module.exports = { createRelationProjectionExecutionService };
