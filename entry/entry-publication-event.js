"use strict";

const ENTRY_PUBLICATION_EVENT_TYPE = "entry.published.v1";

function createEntryPublishedEvent({
  entry,
  aggregateRevision,
  draftId,
  actor,
  edited = false,
  sourceIds = [],
  autoApproved = false,
  bypassQualityGate = false,
  occurredAt
} = {}) {
  const entryId = requiredString(entry?.id, "entry.id");
  const revision = nonNegativeInteger(aggregateRevision, "aggregateRevision");
  const publishedAt = normalizeTimestamp(occurredAt || entry?.updatedAt, "occurredAt");
  const correlationId = String(draftId || "").trim() || `entry:${entryId}`;
  return {
    eventId: `entry-published:${entryId}:revision-${revision}`,
    eventType: ENTRY_PUBLICATION_EVENT_TYPE,
    aggregateType: "entry",
    aggregateId: entryId,
    aggregateRevision: revision,
    occurredAt: publishedAt,
    correlationId,
    causationId: String(draftId || "").trim(),
    producer: "knowledge-entry",
    payload: {
      actor: String(actor || "自动确认"),
      draftId: String(draftId || ""),
      entryId,
      title: String(entry?.title || ""),
      type: String(entry?.type || ""),
      edited: Boolean(edited),
      sourceIds: normalizeStrings(sourceIds),
      sourceRevision: String(entry?.contentHash || entry?.updatedAt || ""),
      deliveryKinds: resolveDeliveryKinds(entry),
      autoApproved: Boolean(autoApproved),
      bypassQualityGate: Boolean(bypassQualityGate)
    }
  };
}

function resolveDeliveryKinds(entry = {}) {
  const weeklyOutputDir = String(entry?.weeklyFinancing?.outputDir || "").trim();
  const declared = normalizeStrings(entry?.financingTrend?.deliveryKinds);
  return normalizeStrings([
    ...(weeklyOutputDir ? ["weekly-financing-email"] : []),
    ...declared
  ]);
}

function normalizeStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function nonNegativeInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return normalized;
}

function normalizeTimestamp(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid timestamp`);
  return date.toISOString();
}

module.exports = { ENTRY_PUBLICATION_EVENT_TYPE, createEntryPublishedEvent };
