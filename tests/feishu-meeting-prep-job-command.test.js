"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MEETING_PREP_COMMAND_VERSION,
  buildMeetingPrepDeliveryUuid,
  buildMeetingPrepJobPayload,
  restoreMeetingPrepJobCommand
} = require("../connectors/feishu/meeting-prep-job-command.js");

test("meeting prep job command serializes the recovery-safe Feishu target and attachment", () => {
  const payload = buildMeetingPrepJobPayload({
    actor: "Alice",
    event: {
      messageId: "material-message",
      chatId: "chat-1",
      senderId: "open-1",
      senderOpenId: "open-1",
      senderUserId: "user-1",
      connectionId: "feishu-primary",
      connectionIndex: 2
    },
    originalMessageId: "command-message",
    prompt: "研究 xLLM",
    transport: "long_connection",
    supplementalFile: {
      filename: "xLLM.pdf",
      fileKey: "file-1",
      mime: "application/pdf",
      size: 1024
    }
  });

  assert.equal(payload.commandVersion, MEETING_PREP_COMMAND_VERSION);
  assert.deepEqual(payload.recipient, {
    receiveId: "chat-1",
    receiveIdType: "chat_id",
    senderId: "open-1",
    senderOpenId: "open-1",
    senderUserId: "user-1"
  });
  assert.deepEqual(payload.connection, { id: "feishu-primary", index: 2 });
  assert.equal(payload.supplementalMaterial.messageId, "material-message");
  assert.equal(payload.supplementalMaterial.mime, "application/pdf");

  const command = restoreMeetingPrepJobCommand({ type: "meeting-prep", payload });
  assert.equal(command.event.chatId, "chat-1");
  assert.equal(command.event.messageId, "material-message");
  assert.equal(command.event.connectionIndex, 2);
  assert.deepEqual(command.configOptions, { connectionIndex: 2 });
  assert.equal(command.supplementalFile.fileKey, "file-1");
});

test("meeting prep delivery UUIDs are stable per job and delivery kind", () => {
  const first = buildMeetingPrepDeliveryUuid("job-1", "pdf");
  assert.equal(first, buildMeetingPrepDeliveryUuid("job-1", "pdf"));
  assert.notEqual(first, buildMeetingPrepDeliveryUuid("job-1", "completion-text"));
  assert.match(first, /^[a-f0-9]{32}$/);
});
