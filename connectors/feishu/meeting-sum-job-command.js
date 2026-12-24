"use strict";

const {
  buildFeishuDeliveryUuid,
  buildFeishuRecipient,
  finiteNumberOrNull
} = require("./background-job-command.js");

const MEETING_SUM_COMMAND_VERSION = 1;

function buildMeetingSumJobPayload({
  actor,
  event = {},
  instructions,
  originalMessageId,
  pdfFile,
  requestedAt,
  transport
} = {}) {
  const connectionIndex = finiteNumberOrNull(event.connectionIndex);
  return {
    commandVersion: MEETING_SUM_COMMAND_VERSION,
    instructions: clean(instructions),
    actor: clean(actor),
    messageId: clean(originalMessageId || event.messageId),
    requestedAt: clean(requestedAt),
    transport: clean(transport),
    recipient: buildFeishuRecipient(event),
    connection: {
      id: clean(event.connectionId),
      index: connectionIndex
    },
    meetingDocument: pdfFile ? {
      filename: clean(pdfFile.filename),
      fileKey: clean(pdfFile.fileKey),
      messageId: clean(event.messageId),
      mime: clean(pdfFile.mime || "application/pdf"),
      size: Math.max(0, Number(pdfFile.size || 0))
    } : null
  };
}

function restoreMeetingSumJobCommand(job = {}) {
  const payload = job.payload && typeof job.payload === "object" ? job.payload : {};
  const recipient = payload.recipient && typeof payload.recipient === "object"
    ? payload.recipient
    : buildLegacyRecipient(payload);
  const connectionIndex = finiteNumberOrNull(payload.connection?.index);
  const pdfFile = restoreMeetingDocument(payload.meetingDocument);
  const originalMessageId = clean(payload.messageId);
  return {
    actor: clean(payload.actor),
    configOptions: connectionIndex === null ? {} : { connectionIndex },
    event: {
      messageId: pdfFile?.messageId || originalMessageId,
      chatId: recipient.receiveIdType === "chat_id" ? recipient.receiveId : "",
      senderId: recipient.senderId || (
        recipient.receiveIdType === "open_id" ? recipient.receiveId : ""
      ),
      senderOpenId: recipient.senderOpenId || (
        recipient.receiveIdType === "open_id" ? recipient.receiveId : ""
      ),
      senderUserId: recipient.senderUserId || (
        recipient.receiveIdType === "user_id" ? recipient.receiveId : ""
      ),
      senderName: clean(payload.actor),
      connectionId: clean(payload.connection?.id),
      ...(connectionIndex === null ? {} : { connectionIndex })
    },
    instructions: clean(payload.instructions),
    originalMessageId,
    pdfFile,
    recipient,
    requestedAt: clean(payload.requestedAt),
    transport: clean(payload.transport)
  };
}

function restoreMeetingDocument(value) {
  if (!value || typeof value !== "object") return null;
  return {
    filename: clean(value.filename),
    fileKey: clean(value.fileKey),
    messageId: clean(value.messageId),
    mime: clean(value.mime || "application/pdf"),
    size: Math.max(0, Number(value.size || 0))
  };
}

function buildLegacyRecipient(payload = {}) {
  const actor = clean(payload.actor);
  return {
    receiveId: actor,
    receiveIdType: actor ? "open_id" : "",
    senderId: actor,
    senderOpenId: actor,
    senderUserId: ""
  };
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  MEETING_SUM_COMMAND_VERSION,
  buildMeetingSumDeliveryUuid: buildFeishuDeliveryUuid,
  buildMeetingSumJobPayload,
  restoreMeetingSumJobCommand
};
