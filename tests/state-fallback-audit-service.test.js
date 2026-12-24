"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  appendFullStateReadFallback,
  appendFullStateWriteFallback
} = require("../shared/state-fallback-audit-service.js");

test("state fallback audit service emits read and write fallback events", async () => {
  const events = [];
  const appendAuditEvent = async (type, detail) => events.push({ type, detail });

  await appendFullStateReadFallback(appendAuditEvent, { actor: "api-router", scope: "api.state" });
  await appendFullStateWriteFallback(appendAuditEvent, {
    actor: "entry-service",
    scope: "entry.write",
    reason: "repository unavailable"
  });

  assert.deepEqual(events.map((event) => event.type), [
    "state.full_state_read_fallback",
    "state.full_state_write_fallback"
  ]);
  assert.equal(events[0].detail.actor, "api-router");
  assert.equal(events[0].detail.scope, "api.state");
  assert.equal(events[0].detail.reason, "");
  assert.equal(events[1].detail.reason, "repository unavailable");
});
