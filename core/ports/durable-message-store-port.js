"use strict";

class OutboxStorePort {
  async appendEvent() {
    throw new Error("OutboxStorePort.appendEvent must be implemented");
  }

  async appendEventWithClient() {
    throw new Error("OutboxStorePort.appendEventWithClient must be implemented");
  }

  async claimEvents() {
    throw new Error("OutboxStorePort.claimEvents must be implemented");
  }

  async markDelivered() {
    throw new Error("OutboxStorePort.markDelivered must be implemented");
  }

  async markFailed() {
    throw new Error("OutboxStorePort.markFailed must be implemented");
  }

  async readDeliveryHealth() {
    throw new Error("OutboxStorePort.readDeliveryHealth must be implemented");
  }
}

class InboxStorePort {
  async claimEffect() {
    throw new Error("InboxStorePort.claimEffect must be implemented");
  }

  async completeEffect() {
    throw new Error("InboxStorePort.completeEffect must be implemented");
  }

  async releaseEffect() {
    throw new Error("InboxStorePort.releaseEffect must be implemented");
  }
}

module.exports = { InboxStorePort, OutboxStorePort };
