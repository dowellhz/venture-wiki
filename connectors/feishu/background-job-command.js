"use strict";

const crypto = require("node:crypto");

function buildFeishuRecipient(event = {}) {
  const chatId = clean(event.chatId);
  const senderOpenId = clean(event.senderOpenId);
  const senderUserId = clean(event.senderUserId);
  const senderId = clean(event.senderId || senderOpenId || senderUserId);
  if (chatId) {
    return { receiveId: chatId, receiveIdType: "chat_id", senderId, senderOpenId, senderUserId };
  }
  if (senderOpenId) {
    return {
      receiveId: senderOpenId,
      receiveIdType: "open_id",
      senderId,
      senderOpenId,
      senderUserId
    };
  }
  if (senderUserId) {
    return {
      receiveId: senderUserId,
      receiveIdType: "user_id",
      senderId,
      senderOpenId,
      senderUserId
    };
  }
  return {
    receiveId: senderId,
    receiveIdType: senderId ? "open_id" : "",
    senderId,
    senderOpenId,
    senderUserId
  };
}

function buildFeishuDeliveryUuid(jobId, kind) {
  return crypto.createHash("sha256")
    .update(`${clean(jobId)}:${clean(kind)}`)
    .digest("hex")
    .slice(0, 32);
}

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  buildFeishuDeliveryUuid,
  buildFeishuRecipient,
  finiteNumberOrNull
};
