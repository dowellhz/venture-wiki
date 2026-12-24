"use strict";

const {
  buildFeishuDeliveryUuid,
  buildFeishuRecipient,
  finiteNumberOrNull
} = require("./background-job-command.js");

const MEETING_PREP_COMMAND_VERSION = 2;

function buildMeetingPrepJobPayload({
  actor,
  event = {},
  originalMessageId,
  supplementalFile,
  prompt,
  transport
}) {
  const connectionIndex = finiteNumberOrNull(event.connectionIndex);
  return {
    commandVersion: MEETING_PREP_COMMAND_VERSION,
    prompt: String(prompt || "").trim(),
    actor: String(actor || "").trim(),
    messageId: String(originalMessageId || event.messageId || "").trim(),
    transport: String(transport || "").trim(),
    recipient: buildFeishuRecipient(event),
    connection: {
      id: String(event.connectionId || "").trim(),
      index: connectionIndex
    },
    supplementalMaterial: supplementalFile ? {
      filename: String(supplementalFile.filename || "").trim(),
      fileKey: String(supplementalFile.fileKey || "").trim(),
      messageId: String(event.messageId || "").trim(),
      mime: String(supplementalFile.mime || "").trim(),
      size: Math.max(0, Number(supplementalFile.size || 0))
    } : null
  };
}

function restoreMeetingPrepJobCommand(job = {}) {
  const payload = job.payload && typeof job.payload === "object" ? job.payload : {};
  const recipient = payload.recipient && typeof payload.recipient === "object"
    ? payload.recipient
    : buildLegacyRecipient(payload);
  const connectionIndex = finiteNumberOrNull(payload.connection?.index);
  const supplementalFile = restoreSupplementalFile(payload.supplementalMaterial);
  const originalMessageId = String(payload.messageId || "").trim();
  const event = {
    messageId: supplementalFile?.messageId || originalMessageId,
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
    senderName: String(payload.actor || "").trim(),
    connectionId: String(payload.connection?.id || "").trim(),
    ...(connectionIndex === null ? {} : { connectionIndex })
  };
  return {
    actor: String(payload.actor || "").trim(),
    configOptions: connectionIndex === null ? {} : { connectionIndex },
    event,
    originalMessageId,
    prompt: String(payload.prompt || "").trim(),
    recipient,
    supplementalFile,
    transport: String(payload.transport || "").trim()
  };
}

function buildMeetingPrepDeliveryUuid(jobId, kind) {
  return buildFeishuDeliveryUuid(jobId, kind);
}

function buildLegacyRecipient(payload = {}) {
  const actor = String(payload.actor || "").trim();
  return {
    receiveId: actor,
    receiveIdType: actor ? "open_id" : "",
    senderId: actor,
    senderOpenId: actor,
    senderUserId: ""
  };
}

function restoreSupplementalFile(value) {
  if (!value || typeof value !== "object") return null;
  return {
    filename: String(value.filename || "").trim(),
    fileKey: String(value.fileKey || "").trim(),
    messageId: String(value.messageId || "").trim(),
    mime: String(value.mime || "").trim(),
    size: Math.max(0, Number(value.size || 0))
  };
}

module.exports = {
  MEETING_PREP_COMMAND_VERSION,
  buildMeetingPrepDeliveryUuid,
  buildMeetingPrepJobPayload,
  restoreMeetingPrepJobCommand
};
