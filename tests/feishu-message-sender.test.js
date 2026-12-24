"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFeishuMessageSender } = require("../connectors/feishu/message-sender.js");

test("Feishu delivery readiness reports missing recipients separately without exposing credentials or IDs", () => {
  const sender = createFeishuMessageSender({
    getBroadcastConnections: () => [{ index: 0 }, { index: 1 }],
    getConfig: () => ({ enabled: true, appId: "private-app", appSecret: "private-secret" }),
    getLastReceiveTarget: (index) => index ? { receiveId: "private-recipient" } : {},
    fetchImpl: () => assert.fail("readiness must not send a message")
  });
  const status = sender.getDeliveryReadiness();
  assert.equal(status[0].credentialsReady, true);
  assert.equal(status[0].recipientReady, false);
  assert.equal(status[0].deliveryReady, false);
  assert.equal(status[1].deliveryReady, true);
  assert.doesNotMatch(JSON.stringify(status), /private-/);
});
