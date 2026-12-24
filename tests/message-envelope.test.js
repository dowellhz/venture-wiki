"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createArtifactReference,
  createCommandEnvelope,
  createDomainEventEnvelope
} = require("../core/contracts/message-envelope.js");
const {
  COMMAND_DISPOSITIONS,
  commandResult
} = require("../core/contracts/command-result.js");

test("command envelope keeps concurrency, identity, tracing, and deadline metadata", () => {
  const command = createCommandEnvelope({
    commandId: "cmd_1",
    commandType: "entry.publish.v1",
    aggregateId: "entry_1",
    expectedRevision: 4,
    idempotencyKey: "entry_1:publish:4",
    actor: { type: "worker", id: "content-worker-1" },
    correlationId: "run_1",
    causationId: "evt_1",
    deadlineAt: "2026-10-05T12:00:00+08:00",
    payload: { decisionId: "decision_1" }
  });

  assert.equal(command.deadlineAt, "2026-10-05T04:00:00.000Z");
  assert.deepEqual(command.actor, { type: "worker", id: "content-worker-1" });
  assert.equal(Object.isFrozen(command), true);
  assert.equal(Object.isFrozen(command.payload), true);
});

test("domain event envelope records the committed aggregate revision", () => {
  const event = createDomainEventEnvelope({
    eventId: "evt_2",
    eventType: "entry.published.v1",
    aggregateType: "entry",
    aggregateId: "entry_1",
    aggregateRevision: 5,
    occurredAt: new Date("2026-10-05T04:00:00.000Z"),
    correlationId: "run_1",
    causationId: "cmd_1",
    producer: "knowledge-entry",
    payload: { versionId: "version_5" }
  });

  assert.equal(event.aggregateRevision, 5);
  assert.equal(event.occurredAt, "2026-10-05T04:00:00.000Z");
});

test("artifact reference validates bounded metadata without carrying content", () => {
  const reference = createArtifactReference({
    artifactId: "artifact_1",
    kind: "research-evidence-bundle",
    revision: 2,
    contentHash: `sha256:${"a".repeat(64)}`,
    bytes: 2048,
    contentType: "application/json",
    schemaVersion: 1
  });

  assert.equal(reference.bytes, 2048);
  assert.equal("content" in reference, false);
  assert.throws(() => createArtifactReference({ ...reference, contentHash: "sha256:bad" }), /sha256 digest/);
});

test("command result exposes stable success and failure dispositions through Result", () => {
  const completed = commandResult(COMMAND_DISPOSITIONS.COMPLETED, { revision: 6 });
  const conflict = commandResult(COMMAND_DISPOSITIONS.CONFLICT, { error: "revision mismatch" });

  assert.equal(completed.ok, true);
  assert.equal(completed.disposition, "completed");
  assert.equal(conflict.ok, false);
  assert.equal(conflict.disposition, "conflict");
  assert.equal(conflict.error, "revision mismatch");
});

test("message envelopes reject missing concurrency and identity fields", () => {
  assert.throws(() => createCommandEnvelope({ commandId: "cmd_1" }), /commandType is required/);
  assert.throws(() => createDomainEventEnvelope({ eventId: "evt_1" }), /eventType is required/);
});
