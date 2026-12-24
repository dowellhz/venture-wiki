"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingRadarAdminActionRouter
} = require("../radar-company/financing-radar-admin-action-router.js");

test("radar admin action router uses authenticated identity for notification reconciliation", async () => {
  let received;
  const runAction = createFinancingRadarAdminActionRouter({
    postgresWikiStore: { isEnabled: () => true },
    notificationReconciliation: { reconcile: async input => { received = input; return { ok: true }; } }
  });
  const result = await runAction({
    action: "retry-notification-after-verification",
    notifyKey: "job:one",
    expectedRevision: 7,
    actor: "forged"
  }, { actor: "authenticated" });
  assert.equal(result.ok, true);
  assert.equal(received.actor, "authenticated");
  assert.equal(received.expectedRevision, 7);
});

test("radar admin action router never accepts a payload actor as authenticated identity", async () => {
  let received;
  const runAction = createFinancingRadarAdminActionRouter({
    postgresWikiStore: { isEnabled: () => true },
    notificationReconciliation: { reconcile: async input => { received = input; return { ok: false }; } }
  });
  await runAction({ action: "confirm-notification-delivered", actor: "forged" }, {});
  assert.equal(received.actor, "");
});

test("radar admin action router rejects local notification mutations before dispatch", async () => {
  let called = false;
  const runAction = createFinancingRadarAdminActionRouter({
    postgresWikiStore: { isEnabled: () => false },
    notificationReconciliation: { reconcile: async () => { called = true; } }
  });
  const result = await runAction({ action: "confirm-notification-delivered" }, { actor: "admin" });
  assert.equal(result.ok, false);
  assert.equal(result.retryable, false);
  assert.equal(called, false);
});

test("radar admin action router forwards authenticated source retry review", async () => {
  let received;
  const runAction = createFinancingRadarAdminActionRouter({
    postgresWikiStore: { isEnabled: () => true },
    sourceRetryAdmin: { grant: async (payload, execution) => { received = { payload, execution }; return { ok: true }; } }
  });
  const result = await runAction({ action: "grant-source-recovery-retry", actor: "forged", evidence: "checked" },
    { actor: "authenticated" });
  assert.equal(result.ok, true); assert.equal(received.execution.actor, "authenticated");
});
