"use strict";

const { Result } = require("../shared/result.js");
const { calculateRetryDelay } = require("../shared/retry.js");

function createOutboxDispatcherService({
  outboxStore,
  inboxStore,
  subscriptionRegistry,
  retryPolicy = {},
  clock = { now: () => new Date() },
  logger = null
} = {}) {
  assertMethod(outboxStore, "claimEvents");
  assertMethod(outboxStore, "markDelivered");
  assertMethod(outboxStore, "markFailed");
  assertMethod(inboxStore, "claimEffect");
  assertMethod(inboxStore, "completeEffect");
  assertMethod(inboxStore, "releaseEffect");
  assertMethod(subscriptionRegistry, "getSubscribers");
  assertMethod(clock, "now");
  const policy = normalizeRetryPolicy(retryPolicy);

  async function drainOnce({ workerId, limit = 50, leaseMs = 30_000 } = {}) {
    const owner = requiredString(workerId, "workerId");
    try {
      const claimed = await outboxStore.claimEvents({
        workerId: owner,
        limit,
        leaseMs,
        now: clock.now()
      });
      const summary = { claimed: claimed.length, delivered: 0, retried: 0, deadLettered: 0 };
      for (const record of claimed) {
        const disposition = await dispatchClaim(record, { workerId: owner, leaseMs });
        summary[disposition] += 1;
      }
      return Result.ok(summary);
    } catch (error) {
      logger?.error?.("outbox drain failed", { error: error?.message || String(error) });
      return Result.fail(error, { claimed: 0, delivered: 0, retried: 0, deadLettered: 0 });
    }
  }

  async function getHealth() {
    if (typeof outboxStore.readDeliveryHealth !== "function") return null;
    return outboxStore.readDeliveryHealth({ now: clock.now() });
  }

  async function dispatchClaim(record, { workerId, leaseMs }) {
    const event = record?.event;
    const subscribers = subscriptionRegistry.getSubscribers(event?.eventType);
    try {
      for (const subscriber of subscribers) {
        await applySubscriber(subscriber, event, { workerId, leaseMs });
      }
      const completion = await outboxStore.markDelivered({
        eventId: event.eventId,
        workerId,
        deliveredAt: clock.now()
      });
      if (!completion?.applied) throw new Error("Outbox claim was lost before delivery commit");
      return "delivered";
    } catch (error) {
      const attempts = Number(record?.delivery?.attempts || 1);
      const deadLetter = attempts >= policy.maxAttempts;
      const now = clock.now();
      const delayMs = calculateRetryDelay({ attempt: attempts, ...policy });
      const failure = await outboxStore.markFailed({
        eventId: event?.eventId,
        workerId,
        error,
        deadLetter,
        now,
        retryAt: new Date(now.getTime() + delayMs)
      });
      if (!failure?.applied) throw new Error("Outbox claim was lost before failure commit");
      logger?.error?.("outbox event delivery failed", {
        eventId: event?.eventId,
        eventType: event?.eventType,
        attempts,
        deadLetter,
        error: error?.message || String(error)
      });
      return deadLetter ? "deadLettered" : "retried";
    }
  }

  async function applySubscriber(subscriber, event, { workerId, leaseMs }) {
    const effectKey = requiredString(subscriber.effectKey(event), "effectKey");
    const identity = {
      consumer: subscriber.consumer,
      eventId: event.eventId,
      effectKey,
      workerId
    };
    const claim = await inboxStore.claimEffect({ ...identity, leaseMs, now: clock.now() });
    if (!claim?.claimed) {
      if (claim?.status === "completed") return;
      throw new Error(`Consumer effect is already in progress: ${subscriber.consumer}`);
    }
    try {
      const result = await subscriber.handler(event);
      if (result?.ok === false) throw new Error(result.error || "Consumer returned a failed Result");
      const completion = await inboxStore.completeEffect({ ...identity, now: clock.now() });
      if (!completion?.applied) throw new Error(`Consumer claim was lost: ${subscriber.consumer}`);
    } catch (error) {
      await inboxStore.releaseEffect({ ...identity, error, now: clock.now() });
      throw error;
    }
  }

  return Object.freeze({ drainOnce, getHealth });
}

function normalizeRetryPolicy(value) {
  return Object.freeze({
    maxAttempts: boundedInteger(value.maxAttempts ?? 5, 1, 100, "maxAttempts"),
    baseDelayMs: boundedInteger(value.baseDelayMs ?? 1_000, 0, 86_400_000, "baseDelayMs"),
    maxDelayMs: boundedInteger(value.maxDelayMs ?? 300_000, 0, 86_400_000, "maxDelayMs"),
    backoff: new Set(["fixed", "linear", "exponential"]).has(value.backoff)
      ? value.backoff
      : "exponential"
  });
}

function boundedInteger(value, minimum, maximum, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < minimum || normalized > maximum) {
    throw new Error(`${label} must be an integer between ${minimum} and ${maximum}`);
  }
  return normalized;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function assertMethod(value, method) {
  if (typeof value?.[method] !== "function") throw new Error(`${method} dependency is required`);
}

module.exports = { createOutboxDispatcherService };
