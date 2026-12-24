"use strict";

const {
  enqueueEntrySearchIndexJob,
  prepareEntrySearchIndexJob
} = require("../entry/entry-search-index-job.js");
const { ENTRY_PUBLICATION_EVENT_TYPE } = require("../entry/entry-publication-event.js");
const { ENTRY_UPDATED_EVENT_TYPE } = require("../entry/entry-updated-event.js");

function createEntryPublicationSubscriptions({
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  notifyEntryPublished = null,
  enqueueWeeklyFinancingDelivery = null,
  enqueueMonthlyFinancingDelivery = null,
  projectEntryIdentity = null
} = {}) {
  if (typeof enqueuePersistedJob !== "function") {
    throw new Error("enqueuePersistedJob is required");
  }
  const searchSubscription = (eventType) => ({
    eventType,
    consumer: "entry-search-index",
    effectKey: revisionEffectKey,
    handler: async (event) => {
      const job = prepareEntrySearchIndexJob({
        entryId: event.aggregateId,
        sourceRevision: event.payload?.sourceRevision || `revision-${event.aggregateRevision}`,
        reason: event.eventType === ENTRY_UPDATED_EVENT_TYPE ? "entry updated" : "entry published"
      });
      const result = await enqueueEntrySearchIndexJob(job, {
        enqueuePersistedJob,
        appendAuditEvent
      });
      if (result?.ok === false) throw new Error(result.error || "Entry search index enqueue failed");
      return result;
    }
  });
  const subscriptions = [
    searchSubscription(ENTRY_PUBLICATION_EVENT_TYPE),
    searchSubscription(ENTRY_UPDATED_EVENT_TYPE)
  ];
  if (typeof notifyEntryPublished === "function") {
    subscriptions.push({
      eventType: ENTRY_PUBLICATION_EVENT_TYPE,
      consumer: "entry-publication-notification",
      effectKey: (event) => `${event.aggregateId}:revision-${event.aggregateRevision}`,
      handler: async (event) => {
        const result = await notifyEntryPublished({
          entryId: event.aggregateId,
          entryRevision: event.aggregateRevision,
          title: String(event.payload?.title || ""),
          type: String(event.payload?.type || ""),
          actor: String(event.payload?.actor || ""),
          correlationId: String(event.correlationId || ""),
          eventId: event.eventId
        });
        if (result?.ok === false) throw new Error(result.error || "Entry publication notification failed");
        return result;
      }
    });
  }
  if (typeof projectEntryIdentity === "function") {
    const identitySubscription = (eventType) => ({
      eventType,
      consumer: "entry-identity-projection",
      effectKey: revisionEffectKey,
      handler: async (event) => {
        const result = await projectEntryIdentity({
          entryId: event.aggregateId,
          entryRevision: event.aggregateRevision,
          eventId: event.eventId
        });
        if (result?.ok === false) throw new Error(result.error || "Entry identity projection failed");
        return result;
      }
    });
    subscriptions.push(
      identitySubscription(ENTRY_PUBLICATION_EVENT_TYPE),
      identitySubscription(ENTRY_UPDATED_EVENT_TYPE)
    );
  }
  if (typeof enqueueWeeklyFinancingDelivery === "function") {
    subscriptions.push(createDeliverySubscription({
      consumer: "weekly-financing-email-enqueue",
      deliveryKind: "weekly-financing-email",
      effectSuffix: "email",
      enqueue: enqueueWeeklyFinancingDelivery,
      label: "Weekly financing"
    }));
  }
  if (typeof enqueueMonthlyFinancingDelivery === "function") {
    subscriptions.push(createDeliverySubscription({
      consumer: "monthly-financing-email-enqueue",
      deliveryKind: "monthly-financing-email",
      effectSuffix: "monthly-email",
      enqueue: enqueueMonthlyFinancingDelivery,
      label: "Monthly financing"
    }));
  }
  return subscriptions;
}

function createDeliverySubscription({ consumer, deliveryKind, effectSuffix, enqueue, label }) {
  return {
    eventType: ENTRY_PUBLICATION_EVENT_TYPE,
    consumer,
    effectKey: (event) => `${event.aggregateId}:revision-${event.aggregateRevision}:${effectSuffix}`,
    handler: async (event) => {
      if (!event.payload?.deliveryKinds?.includes(deliveryKind)) {
        return { ok: true, skipped: true, reason: `not_${deliveryKind.replaceAll("-", "_")}_entry` };
      }
      const result = await enqueue({
        entryId: event.aggregateId,
        entryRevision: event.aggregateRevision,
        eventId: event.eventId
      });
      if (result?.ok === false) throw new Error(result.error || `${label} delivery enqueue failed`);
      return result;
    }
  };
}

function revisionEffectKey(event) {
  return `${event.aggregateId}:revision-${event.aggregateRevision}`;
}

module.exports = { createEntryPublicationSubscriptions };
