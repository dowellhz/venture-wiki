"use strict";

class EventBus {
  constructor({ onError } = {}) {
    this.listeners = new Map();
    this.onError = typeof onError === "function" ? onError : null;
  }

  on(eventName, callback, { id = "", replaySafe = false } = {}) {
    const name = normalizeEventName(eventName);
    if (typeof callback !== "function") throw new Error(`Event "${name}" listener must be a function`);
    const listeners = this.listeners.get(name) || [];
    id = String(id || "").trim();
    if (id && listeners.some(listener => listener.id === id)) throw new Error(`Duplicate event subscriber: ${id}`);
    listeners.push({ callback, id: String(id), replaySafe: replaySafe === true });
    this.listeners.set(name, listeners);
    return () => this.off(name, callback);
  }

  off(eventName, callback) {
    const name = normalizeEventName(eventName);
    const listeners = this.listeners.get(name);
    if (!listeners?.length) return false;
    const next = listeners.filter((listener) => listener.callback !== callback);
    if (next.length) this.listeners.set(name, next);
    else this.listeners.delete(name);
    return next.length !== listeners.length;
  }

  getSubscribers(eventName) {
    return (this.listeners.get(normalizeEventName(eventName)) || []).map(({ id, replaySafe }) => ({ id, replaySafe }));
  }

  async emit(eventName, payload = {}, { subscriberId = "" } = {}) {
    const name = normalizeEventName(eventName);
    const listeners = [...(this.listeners.get(name) || [])].filter(listener => !subscriberId || listener.id === subscriberId);
    if (subscriberId && listeners.length !== 1) throw new Error(`Event subscriber unavailable: ${subscriberId}`);
    const results = await Promise.allSettled(listeners.map(listener => Promise.resolve().then(() => listener.callback(payload, { eventName: name }))));
    for (const result of results) {
      if (result.status === "rejected" && this.onError) {
        await this.onError({ eventName: name, payload, error: result.reason }).catch(() => {});
      }
    }
    return { eventName: name, listenerCount: listeners.length, results };
  }

  listenerCount(eventName) {
    return (this.listeners.get(normalizeEventName(eventName)) || []).length;
  }
}

function createEventBus(options) {
  return new EventBus(options);
}

function normalizeEventName(eventName) {
  const name = String(eventName || "").trim();
  if (!name) throw new Error("Event name is required");
  return name;
}

module.exports = {
  EventBus,
  createEventBus
};
