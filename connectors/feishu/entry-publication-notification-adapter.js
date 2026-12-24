"use strict";

const { createHash } = require("node:crypto");

function createFeishuEntryPublicationNotificationAdapter({ broadcastText } = {}) {
  if (typeof broadcastText !== "function") throw new Error("broadcastText is required");

  return async function notifyEntryPublished(message = {}) {
    const entryId = requiredString(message.entryId, "entryId");
    const title = String(message.title || entryId).trim() || entryId;
    return broadcastText({
      text: `条目「${title}」已发布。`,
      actor: message.actor || "条目发布通知",
      entryId,
      uuid: publicationMessageUuid(message.eventId || `${entryId}:${message.entryRevision}`)
    });
  };
}

function publicationMessageUuid(value) {
  const digest = createHash("sha256").update(String(value || "")).digest("hex").slice(0, 32);
  return `entry-published-${digest}`;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

module.exports = {
  createFeishuEntryPublicationNotificationAdapter,
  publicationMessageUuid
};
