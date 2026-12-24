"use strict";

class QueryBus {
  constructor(handlers = new Map()) {
    this.handlers = normalizeHandlers(handlers);
  }

  register(queryType, handler) {
    const type = normalizeMessageType(queryType);
    if (!handler?.handle) throw new Error(`handler for ${type} must implement handle`);
    this.handlers.set(type, handler);
    return this;
  }

  async execute(query = {}) {
    const type = normalizeMessageType(query.type || query.constructor?.name);
    const handler = this.handlers.get(type);
    if (!handler) throw new Error(`No query handler registered for ${type}`);
    return handler.handle(query);
  }
}

function normalizeHandlers(handlers) {
  if (handlers instanceof Map) return new Map(handlers);
  return new Map(Object.entries(handlers || {}));
}

function normalizeMessageType(value) {
  const type = typeof value === "function" ? value.name : String(value || "").trim();
  if (!type) throw new Error("message type is required");
  return type;
}

module.exports = { QueryBus };
