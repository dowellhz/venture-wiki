"use strict";

function createCommandEnvelope(input = {}) {
  const commandType = requiredIdentifier(input.commandType, "commandType");
  return Object.freeze(compact({
    commandId: requiredString(input.commandId, "commandId"),
    commandType,
    aggregateId: requiredString(input.aggregateId, "aggregateId"),
    expectedRevision: normalizeRevision(input.expectedRevision, "expectedRevision"),
    idempotencyKey: requiredString(input.idempotencyKey, "idempotencyKey"),
    actor: normalizeActor(input.actor),
    correlationId: requiredString(input.correlationId, "correlationId"),
    causationId: optionalString(input.causationId),
    deadlineAt: optionalTimestamp(input.deadlineAt, "deadlineAt"),
    payload: normalizePayload(input.payload)
  }));
}

function createDomainEventEnvelope(input = {}) {
  const eventType = requiredIdentifier(input.eventType, "eventType");
  return Object.freeze(compact({
    eventId: requiredString(input.eventId, "eventId"),
    eventType,
    aggregateType: requiredIdentifier(input.aggregateType, "aggregateType"),
    aggregateId: requiredString(input.aggregateId, "aggregateId"),
    aggregateRevision: normalizeRevision(input.aggregateRevision, "aggregateRevision"),
    occurredAt: requiredTimestamp(input.occurredAt, "occurredAt"),
    correlationId: requiredString(input.correlationId, "correlationId"),
    causationId: optionalString(input.causationId),
    producer: requiredIdentifier(input.producer, "producer"),
    payload: normalizePayload(input.payload)
  }));
}

function createArtifactReference(input = {}) {
  const contentHash = requiredString(input.contentHash, "contentHash");
  if (!/^sha256:[a-f0-9]{64}$/i.test(contentHash)) {
    throw new Error("contentHash must be a sha256 digest");
  }
  return Object.freeze({
    artifactId: requiredString(input.artifactId, "artifactId"),
    kind: requiredIdentifier(input.kind, "kind"),
    revision: normalizeRevision(input.revision, "revision"),
    contentHash: contentHash.toLowerCase(),
    bytes: normalizeNonNegativeInteger(input.bytes, "bytes"),
    contentType: requiredString(input.contentType, "contentType"),
    schemaVersion: normalizePositiveInteger(input.schemaVersion, "schemaVersion")
  });
}

function normalizeActor(actor) {
  if (!actor || typeof actor !== "object" || Array.isArray(actor)) {
    throw new Error("actor must be an object");
  }
  return Object.freeze({
    type: requiredIdentifier(actor.type, "actor.type"),
    id: requiredString(actor.id, "actor.id")
  });
}

function normalizePayload(payload) {
  if (payload === undefined) return Object.freeze({});
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("payload must be an object");
  }
  return Object.freeze({ ...payload });
}

function requiredIdentifier(value, label) {
  const normalized = requiredString(value, label);
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function optionalString(value) {
  const normalized = String(value || "").trim();
  return normalized || undefined;
}

function normalizeRevision(value, label) {
  return normalizeNonNegativeInteger(value, label);
}

function normalizePositiveInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return normalized;
}

function normalizeNonNegativeInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return normalized;
}

function requiredTimestamp(value, label) {
  const timestamp = optionalTimestamp(value, label);
  if (!timestamp) throw new Error(`${label} is required`);
  return timestamp;
}

function optionalTimestamp(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid timestamp`);
  return date.toISOString();
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

module.exports = {
  createArtifactReference,
  createCommandEnvelope,
  createDomainEventEnvelope
};
