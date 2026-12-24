"use strict";

const { EventStorePort } = require("../../core/ports/event-store-port.js");

class InMemoryEventStore extends EventStorePort {
  constructor(seed = {}) {
    super();
    this.streams = new Map();
    for (const [aggregateId, events] of Object.entries(seed || {})) {
      this.streams.set(aggregateId, (events || []).map(cloneEvent));
    }
  }

  async loadEvents(aggregateId) {
    return (this.streams.get(String(aggregateId || "").trim()) || []).map(cloneEvent);
  }

  async appendEvents(aggregateId, events = [], expectedVersion = 0) {
    const id = String(aggregateId || "").trim();
    if (!id) throw new Error("aggregateId required");
    const current = this.streams.get(id) || [];
    if (current.length !== Number(expectedVersion || 0)) throw new Error("Event stream version conflict");
    const nextEvents = (events || []).map((event, index) => ({
      ...cloneEvent(event),
      version: Number(event.version || expectedVersion + index + 1)
    }));
    this.streams.set(id, [...current, ...nextEvents]);
    return { ok: true, aggregateId: id, appended: nextEvents.length, version: current.length + nextEvents.length };
  }
}

function cloneEvent(event = {}) {
  return {
    type: event.type || event.eventType || "",
    payload: { ...(event.payload || {}) },
    version: Number(event.version || 0),
    createdAt: event.createdAt || ""
  };
}

module.exports = { InMemoryEventStore };
