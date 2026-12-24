"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingNotificationReconciliationService
} = require("../radar-company/financing-notification-reconciliation-service.js");

test("notification reconciliation records an explicit verified non-delivery before retry", async () => {
  const calls = [];
  const audits = [];
  const service = createFinancingNotificationReconciliationService({
    store: { reconcileFinancingRadarNotification: async input => {
      calls.push(input);
      return { ok: true, claim: { notifyKey: input.notifyKey, status: "retryable" } };
    } },
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    getStatus: async () => ({ notifications: { available: true } })
  });
  const result = await service.reconcile({
    action: "retry-notification-after-verification",
    notifyKey: "job:one",
    expectedRevision: 4,
    actor: "admin",
    reason: "会话中未找到"
  });
  assert.equal(result.ok, true);
  assert.equal(calls[0].decision, "confirmed-not-delivered");
  assert.equal(calls[0].actor, "admin");
  assert.equal(audits[0].type, "financing.radar.feishu.notification_reconciled");
  assert.match(result.message, /重新领取一次/);
});

test("notification reconciliation does not audit or refresh after a version conflict", async () => {
  let audited = false;
  let statusReads = 0;
  const service = createFinancingNotificationReconciliationService({
    store: { reconcileFinancingRadarNotification: async () => ({
      ok: false, code: "RADAR_NOTIFICATION_RECONCILIATION_CONFLICT", error: "请刷新"
    }) },
    audit: { record: async () => { audited = true; } },
    getStatus: async () => { statusReads += 1; return {}; }
  });
  const result = await service.reconcile({
    action: "confirm-notification-delivered",
    notifyKey: "job:one",
    expectedRevision: 4,
    actor: "admin"
  });
  assert.equal(result.ok, false);
  assert.equal(audited, false);
  assert.equal(statusReads, 0);
});

test("notification reconciliation refuses missing authoritative capability", async () => {
  const service = createFinancingNotificationReconciliationService({});
  const result = await service.reconcile({ action: "confirm-notification-delivered" });
  assert.equal(result.code, "RADAR_NOTIFICATION_RECONCILIATION_UNAVAILABLE");
  assert.equal(result.retryable, false);
});
