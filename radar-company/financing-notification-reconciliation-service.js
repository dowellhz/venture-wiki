"use strict";

const { Result } = require("../shared/result.js");

function createFinancingNotificationReconciliationService({ store, audit, getStatus } = {}) {
  async function reconcile(payload = {}) {
    if (typeof store?.reconcileFinancingRadarNotification !== "function") {
      return Result.fail("融资雷达通知核对仓储不可用", {
        code: "RADAR_NOTIFICATION_RECONCILIATION_UNAVAILABLE",
        retryable: false
      });
    }
    const action = String(payload.action || "").trim();
    const decision = action === "confirm-notification-delivered" ? "confirmed-delivered"
      : action === "retry-notification-after-verification" ? "confirmed-not-delivered" : "";
    if (!decision) return Result.fail("通知核对操作无效", {
      code: "RADAR_NOTIFICATION_RECONCILIATION_DECISION_INVALID",
      retryable: false
    });
    const actor = String(payload.actor || "").trim();
    const result = await store.reconcileFinancingRadarNotification({
      notifyKey: payload.notifyKey,
      expectedRevision: payload.expectedRevision,
      decision,
      actor,
      reason: payload.reason
    });
    if (!result?.ok) return result;
    await audit.record("financing.radar.feishu.notification_reconciled", {
      actor,
      notifyKey: result.claim?.notifyKey || String(payload.notifyKey || ""),
      decision,
      previousRevision: Number(payload.expectedRevision || 0),
      nextStatus: result.claim?.status || ""
    });
    return {
      ok: true,
      action,
      message: decision === "confirmed-delivered"
        ? "已将通知核对为已送达，不会再次发送。"
        : "已确认此前未送达；后台将按原任务重新领取一次通知发送。",
      ...(await getStatus())
    };
  }

  return { reconcile };
}

module.exports = { createFinancingNotificationReconciliationService };
