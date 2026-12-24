"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFeishuEntryPublicationNotificationAdapter,
  publicationMessageUuid
} = require("../connectors/feishu/entry-publication-notification-adapter.js");

test("entry publication adapter sends a stable idempotent Feishu message", async () => {
  const calls = [];
  const notify = createFeishuEntryPublicationNotificationAdapter({
    broadcastText: async (message) => {
      calls.push(message);
      return { ok: true, sent: 1 };
    }
  });

  const result = await notify({
    entryId: "entry_1",
    entryRevision: 7,
    eventId: "entry-published:entry_1:revision-7",
    title: "示例公司",
    actor: "自动确认"
  });

  assert.deepEqual(result, { ok: true, sent: 1 });
  assert.deepEqual(calls, [{
    text: "条目「示例公司」已发布。",
    actor: "自动确认",
    entryId: "entry_1",
    uuid: publicationMessageUuid("entry-published:entry_1:revision-7")
  }]);
  assert.equal(calls[0].uuid.length, 48);
});

test("entry publication adapter rejects an event without an entry identity", async () => {
  const notify = createFeishuEntryPublicationNotificationAdapter({ broadcastText: async () => ({ ok: true }) });
  await assert.rejects(() => notify({ eventId: "event_1" }), /entryId is required/);
});
