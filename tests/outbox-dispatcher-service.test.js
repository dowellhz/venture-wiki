"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createEventSubscriptionRegistry
} = require("../workflow-runtime/event-subscription-registry.js");
const {
  createOutboxDispatcherService
} = require("../workflow-runtime/outbox-dispatcher-service.js");

test("dispatcher delivers every subscriber and commits inbox effects before the outbox event", async () => {
  const calls = [];
  const registry = createEventSubscriptionRegistry({ subscriptions: [
    subscription("search-index", calls),
    subscription("delivery", calls)
  ] });
  const service = createService({ registry, calls });

  const result = await service.drainOnce({ workerId: "dispatcher-1" });

  assert.equal(result.ok, true);
  assert.deepEqual({ ...result }, {
    ok: true,
    claimed: 1,
    delivered: 1,
    retried: 0,
    deadLettered: 0
  });
  assert.deepEqual(calls.filter((call) => call[0] === "handle").map((call) => call[1]), [
    "search-index", "delivery"
  ]);
  assert.equal(calls.at(-1)[0], "delivered");
});

test("dispatcher skips a completed inbox effect on redelivery", async () => {
  const calls = [];
  const registry = createEventSubscriptionRegistry({ subscriptions: [subscription("search-index", calls)] });
  const service = createService({ registry, calls, claimEffect: async () => ({ claimed: false, status: "completed" }) });

  const result = await service.drainOnce({ workerId: "dispatcher-1" });

  assert.equal(result.delivered, 1);
  assert.equal(calls.some((call) => call[0] === "handle"), false);
});

test("dispatcher resumes after a partial multi-consumer delivery without repeating completed effects", async () => {
  const handled = [];
  const completed = new Set();
  let deliveryAttempt = 0;
  const registry = createEventSubscriptionRegistry({ subscriptions: [
    subscription("search-index", handled),
    {
      ...subscription("delivery", handled),
      handler: async (event) => {
        handled.push(["handle", "delivery", event.eventId]);
        if (deliveryAttempt === 0) throw new Error("process interrupted before delivery completion");
        return Result.ok();
      }
    }
  ] });
  const event = eventFixture();
  const dispatcher = createOutboxDispatcherService({
    subscriptionRegistry: registry,
    clock: { now: () => new Date("2026-10-05T00:00:00.000Z") },
    retryPolicy: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0 },
    outboxStore: {
      claimEvents: async () => [{ event, delivery: { attempts: deliveryAttempt + 1 } }],
      markDelivered: async () => ({ applied: true }),
      markFailed: async () => ({ applied: true })
    },
    inboxStore: {
      claimEffect: async ({ consumer }) => completed.has(consumer)
        ? { claimed: false, status: "completed" }
        : { claimed: true, status: "processing" },
      completeEffect: async ({ consumer }) => { completed.add(consumer); return { applied: true }; },
      releaseEffect: async () => ({ applied: true })
    }
  });

  const first = await dispatcher.drainOnce({ workerId: "dispatcher-1" });
  deliveryAttempt += 1;
  const second = await dispatcher.drainOnce({ workerId: "dispatcher-2" });

  assert.equal(first.retried, 1);
  assert.equal(second.delivered, 1);
  assert.equal(handled.filter((call) => call[1] === "search-index").length, 1);
  assert.equal(handled.filter((call) => call[1] === "delivery").length, 2);
});

test("dispatcher releases a failed effect and schedules an outbox retry", async () => {
  const calls = [];
  const registry = createEventSubscriptionRegistry({ subscriptions: [{
    eventType: "entry.published.v1",
    consumer: "search-index",
    handler: async () => Result.fail("index unavailable")
  }] });
  const service = createService({ registry, calls, attempts: 2 });

  const result = await service.drainOnce({ workerId: "dispatcher-1" });

  assert.equal(result.retried, 1);
  assert.equal(result.deadLettered, 0);
  assert.ok(calls.some((call) => call[0] === "release"));
  const failure = calls.find((call) => call[0] === "failed")[1];
  assert.equal(failure.deadLetter, false);
  assert.equal(failure.retryAt.toISOString(), "2026-10-05T00:00:02.000Z");
});

test("dispatcher dead-letters after the bounded attempt budget", async () => {
  const calls = [];
  const registry = createEventSubscriptionRegistry({ subscriptions: [{
    eventType: "entry.published.v1",
    consumer: "search-index",
    handler: async () => { throw new Error("still unavailable"); }
  }] });
  const service = createService({ registry, calls, attempts: 3, maxAttempts: 3 });

  const result = await service.drainOnce({ workerId: "dispatcher-1" });

  assert.equal(result.deadLettered, 1);
  assert.equal(calls.find((call) => call[0] === "failed")[1].deadLetter, true);
});

test("subscription registry rejects duplicate consumers and uses revision effect keys", () => {
  const registry = createEventSubscriptionRegistry();
  registry.register({ eventType: "entry.published.v1", consumer: "search-index", handler: async () => {} });
  assert.throws(() => registry.register({
    eventType: "entry.published.v1", consumer: "search-index", handler: async () => {}
  }), /already subscribed/);
  const [subscriber] = registry.getSubscribers("entry.published.v1");
  assert.equal(subscriber.effectKey(eventFixture()), "entry_1:revision-3");
});

function createService({ registry, calls, attempts = 1, maxAttempts = 3, claimEffect } = {}) {
  const event = eventFixture();
  const clock = { now: () => new Date("2026-10-05T00:00:00.000Z") };
  return createOutboxDispatcherService({
    subscriptionRegistry: registry,
    clock,
    retryPolicy: { maxAttempts, baseDelayMs: 1_000, maxDelayMs: 10_000 },
    logger: { error: (...args) => calls.push(["log", ...args]) },
    outboxStore: {
      claimEvents: async () => [{ event, delivery: { attempts } }],
      markDelivered: async (input) => { calls.push(["delivered", input]); return { applied: true }; },
      markFailed: async (input) => { calls.push(["failed", input]); return { applied: true }; }
    },
    inboxStore: {
      claimEffect: claimEffect || (async (input) => { calls.push(["claim", input]); return { claimed: true }; }),
      completeEffect: async (input) => { calls.push(["complete", input]); return { applied: true }; },
      releaseEffect: async (input) => { calls.push(["release", input]); return { applied: true }; }
    }
  });
}

function subscription(consumer, calls) {
  return {
    eventType: "entry.published.v1",
    consumer,
    handler: async (event) => { calls.push(["handle", consumer, event.eventId]); return Result.ok(); }
  };
}

function eventFixture() {
  return {
    eventId: "evt_1",
    eventType: "entry.published.v1",
    aggregateType: "entry",
    aggregateId: "entry_1",
    aggregateRevision: 3,
    occurredAt: "2026-10-05T00:00:00.000Z",
    correlationId: "run_1",
    producer: "knowledge-entry",
    payload: {}
  };
}
