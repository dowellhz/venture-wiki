"use strict";

const { Result } = require("../shared/result.js");

function createFinancingRecoveryAdminService({ store, audit, getStatus }) {
  async function retry(payload = {}) {
    const taskId = String(payload.taskId || "").trim();
    const revision = Number(payload.expectedRevision);
    if (!taskId || payload.expectedRevision === undefined || payload.expectedRevision === null || payload.expectedRevision === "" || !Number.isSafeInteger(revision) || revision < 0) {
      return Result.fail("缺少有效的恢复记录及版本，请刷新页面", { code: "INVALID_RECOVERY_REQUEST" });
    }
    if (!store?.isEnabled?.() || !store.retryRadarJobRecovery) {
      return Result.fail("当前存储不支持持久化恢复重试", { code: "RECOVERY_UNAVAILABLE" });
    }
    const actor = String(payload.actor || "融资雷达管理");
    const result = await store.retryRadarJobRecovery({ taskId, expectedRevision: revision, actor });
    if (!result?.ok) return result || Result.fail("恢复记录更新失败");
    await audit.record("financing.radar.recovery.retry", { actor, taskId, expectedRevision: revision });
    return { ...(await getStatus()), ok: true, action: "retry-recovery", message: "恢复操作已重新排队；内容生成次数和已有草稿已保留。" };
  }
  return { retry };
}

module.exports = { createFinancingRecoveryAdminService };
