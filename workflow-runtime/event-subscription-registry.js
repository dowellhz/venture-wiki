"use strict";

function createEventSubscriptionRegistry({ subscriptions = [] } = {}) {
  const byEventType = new Map();

  function register(subscription = {}) {
    const eventType = requiredIdentifier(subscription.eventType, "eventType");
    const consumer = requiredIdentifier(subscription.consumer, "consumer");
    const handler = normalizeHandler(subscription.handler, consumer);
    const effectKey = normalizeEffectKey(subscription.effectKey);
    const current = byEventType.get(eventType) || [];
    if (current.some((item) => item.consumer === consumer)) {
      throw new Error(`Consumer "${consumer}" is already subscribed to "${eventType}"`);
    }
    current.push(Object.freeze({ consumer, effectKey, handler }));
    byEventType.set(eventType, current);
    return api;
  }

  function getSubscribers(eventType) {
    return [...(byEventType.get(String(eventType || "").trim()) || [])];
  }

  function describe() {
    return [...byEventType.entries()]
      .flatMap(([eventType, values]) => values.map(({ consumer }) => ({ eventType, consumer })))
      .sort((left, right) => `${left.eventType}:${left.consumer}`.localeCompare(`${right.eventType}:${right.consumer}`));
  }

  const api = Object.freeze({ describe, getSubscribers, register });
  for (const subscription of subscriptions) register(subscription);
  return api;
}

function normalizeEffectKey(value) {
  if (typeof value === "function") return value;
  if (typeof value === "string" && value.trim()) return () => value.trim();
  return (event) => `${event.aggregateId}:revision-${event.aggregateRevision}`;
}

function normalizeHandler(value, consumer) {
  if (typeof value === "function") return value;
  if (typeof value?.handle === "function") return value.handle.bind(value);
  throw new Error(`Event consumer "${consumer}" must provide a handler`);
}

function requiredIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

module.exports = { createEventSubscriptionRegistry };
