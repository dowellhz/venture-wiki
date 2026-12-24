"use strict";

const { randomUUID } = require("node:crypto");

function createAuditEventAppender({
  recordAuditEvent,
  isEnabled = () => true,
  now = () => new Date().toISOString(),
  id = () => `audit_${randomUUID()}`
} = {}) {
  return async function appendAuditEvent(type, detail = {}) {
    if (typeof isEnabled === "function" && !isEnabled()) return null;
    if (typeof recordAuditEvent !== "function") {
      throw new TypeError("recordAuditEvent is required when audit persistence is enabled");
    }
    const event = {
      id: id(),
      type: String(type || "").trim(),
      at: now(),
      detail
    };
    if (!event.type) throw new TypeError("audit event type is required");
    const result = await recordAuditEvent(event);
    if (result?.ok === false) throw new Error(result.error || "audit event persistence failed");
    return event;
  };
}

module.exports = { createAuditEventAppender };
