"use strict";

async function appendFullStateReadFallback(appendAuditEvent, detail = {}) {
  return appendFullStateFallbackAudit(appendAuditEvent, "state.full_state_read_fallback", detail);
}

async function appendFullStateWriteFallback(appendAuditEvent, detail = {}) {
  return appendFullStateFallbackAudit(appendAuditEvent, "state.full_state_write_fallback", detail);
}

async function appendFullStateFallbackAudit(appendAuditEvent, type, detail = {}) {
  if (typeof appendAuditEvent !== "function") return null;
  return appendAuditEvent(type, {
    actor: detail.actor || "system",
    scope: detail.scope || "",
    reason: detail.reason || "",
    ...detail
  });
}

function createFullStateFallbackReader({ readState, appendAuditEvent, actor = "system" } = {}) {
  if (typeof readState !== "function") return null;
  return async (scope = "", detail = {}) => {
    await appendFullStateReadFallback(appendAuditEvent, {
      actor,
      scope,
      reason: detail.reason || "repository unavailable",
      ...detail
    });
    return readState();
  };
}

module.exports = {
  appendFullStateReadFallback,
  appendFullStateWriteFallback,
  createFullStateFallbackReader
};
