"use strict";

class EventStorePort {
  async loadEvents() {
    throw new Error("EventStorePort.loadEvents must be implemented");
  }

  async appendEvents() {
    throw new Error("EventStorePort.appendEvents must be implemented");
  }
}

module.exports = { EventStorePort };
