"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createEntryPublicationSubscriptions
} = require("../workflow-runtime/entry-publication-subscriptions.js");

test("entry publication subscription enqueues one revision-stable search indexing job", async () => {
  const calls = [];
  const [subscription] = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async (jobId, metadata) => {
      calls.push({ jobId, metadata });
      return { ok: true, queued: true };
    },
    appendAuditEvent: async () => {}
  });
  const event = {
    eventId: "entry-published:entry_1:revision-4",
    eventType: "entry.published.v1",
    aggregateId: "entry_1",
    aggregateRevision: 4,
    payload: { sourceRevision: "hash_4" }
  };

  await subscription.handler(event);
  await subscription.handler(event);

  assert.equal(subscription.effectKey(event), "entry_1:revision-4");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].jobId, calls[1].jobId);
  assert.equal(calls[0].metadata.payload.sourceHash, "hash_4");
  assert.equal(calls[0].metadata.payload.entryId, "entry_1");
});

test("entry publication subscription propagates a queue Result failure", async () => {
  const [subscription] = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: false, error: "queue unavailable" })
  });
  await assert.rejects(() => subscription.handler({
    aggregateId: "entry_1",
    aggregateRevision: 1,
    payload: {}
  }), /queue unavailable/);
});

test("entry update reuses indexing and identity projections without publication delivery", async () => {
  const indexed = [];
  const projected = [];
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async (...args) => { indexed.push(args); return { ok: true }; },
    projectEntryIdentity: async (message) => { projected.push(message); return { ok: true }; },
    notifyEntryPublished: async () => { throw new Error("must not notify"); },
    enqueueWeeklyFinancingDelivery: async () => { throw new Error("must not deliver"); }
  });
  const updates = subscriptions.filter((item) => item.eventType === "entry.updated.v1");
  assert.deepEqual(updates.map((item) => item.consumer), [
    "entry-search-index",
    "entry-identity-projection"
  ]);
  const event = {
    eventId: "entry-updated:entry_1:revision-3",
    eventType: "entry.updated.v1",
    aggregateId: "entry_1",
    aggregateRevision: 3,
    payload: { sourceRevision: "hash_3" }
  };
  for (const subscription of updates) await subscription.handler(event);
  assert.equal(indexed.length, 1);
  assert.equal(projected.length, 1);
});

test("entry publication notification uses a revision-stable effect and narrow delivery port", async () => {
  const calls = [];
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    notifyEntryPublished: async (message) => {
      calls.push(message);
      return { ok: true, sent: 1 };
    }
  });
  const notification = subscriptions.find((item) => item.consumer === "entry-publication-notification");
  const event = {
    eventId: "entry-published:entry_1:revision-4",
    eventType: "entry.published.v1",
    aggregateId: "entry_1",
    aggregateRevision: 4,
    correlationId: "draft_1",
    payload: { title: "示例公司", type: "公司", actor: "自动确认" }
  };

  assert.ok(notification);
  assert.equal(notification.effectKey(event), "entry_1:revision-4");
  const result = await notification.handler(event);

  assert.deepEqual(result, { ok: true, sent: 1 });
  assert.deepEqual(calls, [{
    entryId: "entry_1",
    entryRevision: 4,
    title: "示例公司",
    type: "公司",
    actor: "自动确认",
    correlationId: "draft_1",
    eventId: "entry-published:entry_1:revision-4"
  }]);
});

test("entry publication does not enqueue weekly delivery for unrelated entries", async () => {
  let calls = 0;
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    enqueueWeeklyFinancingDelivery: async () => { calls += 1; return { ok: true }; }
  });
  const delivery = subscriptions.find((item) => item.consumer === "weekly-financing-email-enqueue");
  const result = await delivery.handler({
    eventId: "event_1",
    aggregateId: "company_1",
    aggregateRevision: 1,
    payload: { deliveryKinds: [] }
  });
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
});

test("entry publication notification exposes delivery failure for outbox retry", async () => {
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    notifyEntryPublished: async () => ({ ok: false, error: "transport unavailable" })
  });
  const notification = subscriptions.find((item) => item.consumer === "entry-publication-notification");

  await assert.rejects(() => notification.handler({
    eventId: "event_1",
    aggregateId: "entry_1",
    aggregateRevision: 1,
    payload: {}
  }), /transport unavailable/);
});

test("entry publication projects identity through a revision-idempotent consumer", async () => {
  const calls = [];
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    projectEntryIdentity: async (message) => { calls.push(message); return { ok: true }; }
  });
  const projection = subscriptions.find((item) => item.consumer === "entry-identity-projection");
  const event = {
    eventId: "entry-published:company_1:revision-5",
    aggregateId: "company_1",
    aggregateRevision: 5,
    payload: {}
  };

  assert.ok(projection);
  assert.equal(projection.effectKey(event), "company_1:revision-5");
  await projection.handler(event);
  assert.deepEqual(calls, [{
    entryId: "company_1",
    entryRevision: 5,
    eventId: "entry-published:company_1:revision-5"
  }]);
});

test("entry publication enqueues weekly delivery with an email-specific effect key", async () => {
  const calls = [];
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    enqueueWeeklyFinancingDelivery: async (message) => {
      calls.push(message);
      return { ok: true, queued: true };
    }
  });
  const delivery = subscriptions.find((item) => item.consumer === "weekly-financing-email-enqueue");
  const event = {
    eventId: "entry-published:weekly_1:revision-2",
    aggregateId: "weekly_1",
    aggregateRevision: 2,
    payload: { deliveryKinds: ["weekly-financing-email"] }
  };

  assert.ok(delivery);
  assert.equal(delivery.effectKey(event), "weekly_1:revision-2:email");
  assert.deepEqual(await delivery.handler(event), { ok: true, queued: true });
  assert.deepEqual(calls, [{
    entryId: "weekly_1",
    entryRevision: 2,
    eventId: "entry-published:weekly_1:revision-2"
  }]);
});

test("entry publication enqueues monthly delivery through an independent idempotent effect", async () => {
  const calls = [];
  const subscriptions = createEntryPublicationSubscriptions({
    enqueuePersistedJob: async () => ({ ok: true }),
    enqueueMonthlyFinancingDelivery: async (message) => {
      calls.push(message);
      return { ok: true, queued: true };
    }
  });
  const delivery = subscriptions.find((item) => item.consumer === "monthly-financing-email-enqueue");
  const event = {
    eventId: "entry-published:monthly_1:revision-4",
    aggregateId: "monthly_1",
    aggregateRevision: 4,
    payload: { deliveryKinds: ["monthly-financing-email"] }
  };

  assert.equal(delivery.effectKey(event), "monthly_1:revision-4:monthly-email");
  assert.deepEqual(await delivery.handler(event), { ok: true, queued: true });
  assert.deepEqual(calls, [{
    entryId: "monthly_1",
    entryRevision: 4,
    eventId: "entry-published:monthly_1:revision-4"
  }]);
});
