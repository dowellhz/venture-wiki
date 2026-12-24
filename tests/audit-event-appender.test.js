"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createAuditEventAppender } = require("../shared/audit-event-appender.js");

test("audit event appender adapts type and detail to the structured store contract", async () => {
  const recorded = [];
  const appendAuditEvent = createAuditEventAppender({
    recordAuditEvent: async (event) => {
      recorded.push(event);
      return { ok: true };
    },
    isEnabled: () => true,
    now: () => "2026-08-08T10:00:00.000Z",
    id: () => "audit_weekly_report"
  });

  const event = await appendAuditEvent("model.token_usage", { totalTokens: 42 });

  assert.deepEqual(event, {
    id: "audit_weekly_report",
    type: "model.token_usage",
    at: "2026-08-08T10:00:00.000Z",
    detail: { totalTokens: 42 }
  });
  assert.deepEqual(recorded, [event]);
});

test("audit event appender is a no-op when persistence is disabled", async () => {
  const appendAuditEvent = createAuditEventAppender({
    isEnabled: () => false
  });

  assert.equal(await appendAuditEvent("model.token_usage", {}), null);
});

test("audit event appender surfaces structured store failures", async () => {
  const appendAuditEvent = createAuditEventAppender({
    recordAuditEvent: async () => ({ ok: false, error: "postgres unavailable" }),
    id: () => "audit_failed"
  });

  await assert.rejects(
    appendAuditEvent("model.token_usage", {}),
    /postgres unavailable/
  );
});
