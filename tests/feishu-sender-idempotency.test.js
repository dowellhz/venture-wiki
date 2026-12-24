"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  broadcastFeishuText,
  sendFeishuFileMessageToReceiveId,
  sendFeishuTextMessageToReceiveId
} = require("../connectors/feishu/sender.js");

const config = {
  baseUrl: "https://feishu.test",
  appId: "app-id",
  appSecret: "app-secret",
  canDownloadFiles: true
};

test("Feishu text delivery forwards a stable UUID and returns the message id", async () => {
  const requests = [];
  const result = await sendFeishuTextMessageToReceiveId({
    config,
    receiveId: "chat-1",
    receiveIdType: "chat_id",
    text: "研究完成",
    uuid: "stable-text-uuid",
    fetchImpl: createFetch([
      { tenant_access_token: "token" },
      { code: 0, data: { message_id: "message-text-1" } }
    ], requests)
  });

  assert.equal(result.ok, true);
  assert.equal(result.messageId, "message-text-1");
  const body = JSON.parse(requests[1].options.body);
  assert.equal(body.uuid, "stable-text-uuid");
});

test("Feishu file delivery forwards a stable UUID and returns file and message ids", async () => {
  const requests = [];
  const result = await sendFeishuFileMessageToReceiveId({
    config,
    receiveId: "chat-1",
    receiveIdType: "chat_id",
    filename: "xLLM.pdf",
    mime: "application/pdf",
    buffer: Buffer.from("%PDF"),
    uuid: "stable-file-uuid",
    fetchImpl: createFetch([
      { tenant_access_token: "token" },
      { code: 0, data: { file_key: "file-key-1" } },
      { code: 0, data: { message_id: "message-file-1" } }
    ], requests)
  });

  assert.equal(result.ok, true);
  assert.equal(result.fileKey, "file-key-1");
  assert.equal(result.messageId, "message-file-1");
  const body = JSON.parse(requests[2].options.body);
  assert.equal(body.uuid, "stable-file-uuid");
});

test("Feishu broadcast delivery forwards the outbox UUID", async () => {
  const requests = [];
  const result = await broadcastFeishuText({
    text: "条目已发布",
    uuid: "stable-outbox-uuid",
    connections: [{ index: 0 }],
    getConfig: () => ({ ...config, enabled: true, name: "default" }),
    getLastReceiveTarget: () => ({ receiveId: "chat-1", receiveIdType: "chat_id" }),
    fetchImpl: createFetch([
      { tenant_access_token: "token" },
      { code: 0, data: { message_id: "message-broadcast-1" } }
    ], requests),
    appendAuditEvent: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(JSON.parse(requests[1].options.body).uuid, "stable-outbox-uuid");
});

function createFetch(payloads, requests) {
  let index = 0;
  return async (url, options = {}) => {
    requests.push({ url, options });
    const payload = payloads[index];
    index += 1;
    return {
      ok: true,
      json: async () => payload
    };
  };
}
