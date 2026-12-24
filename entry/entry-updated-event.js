"use strict";

const ENTRY_UPDATED_EVENT_TYPE = "entry.updated.v1";

function createEntryUpdatedEvent({
  entry,
  aggregateRevision,
  actor,
  reason,
  changedFields = [],
  correlationId = "",
  occurredAt
} = {}) {
  const entryId = String(entry?.id || "").trim();
  const revision = Number(aggregateRevision);
  const timestamp = new Date(occurredAt || entry?.updatedAt || Date.now());
  if (!entryId) throw new Error("entry.id is required");
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("aggregateRevision is invalid");
  if (!Number.isFinite(timestamp.getTime())) throw new Error("occurredAt is invalid");
  return {
    eventId: `entry-updated:${entryId}:revision-${revision}`,
    eventType: ENTRY_UPDATED_EVENT_TYPE,
    aggregateType: "entry",
    aggregateId: entryId,
    aggregateRevision: revision,
    occurredAt: timestamp.toISOString(),
    correlationId: String(correlationId || `entry:${entryId}`),
    causationId: "",
    producer: "knowledge-entry",
    payload: {
      actor: String(actor || "system"),
      reason: String(reason || "entry updated"),
      entryId,
      title: String(entry?.title || ""),
      type: String(entry?.type || ""),
      sourceIds: uniqueStrings(entry?.sourceIds),
      sourceRevision: String(entry?.contentHash || entry?.updatedAt || `revision-${revision}`),
      changedFields: uniqueStrings(changedFields)
    }
  };
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean))];
}

module.exports = { ENTRY_UPDATED_EVENT_TYPE, createEntryUpdatedEvent };
