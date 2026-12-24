"use strict";

class CommandBus {
  constructor(handlers = new Map()) {
    this.handlers = normalizeHandlers(handlers);
  }

  register(commandType, handler) {
    const type = normalizeMessageType(commandType);
    if (!handler?.handle) throw new Error(`handler for ${type} must implement handle`);
    this.handlers.set(type, handler);
    return this;
  }

  async dispatch(command = {}) {
    const type = normalizeMessageType(command.type || command.constructor?.name);
    const handler = this.handlers.get(type);
    if (!handler) throw new Error(`No command handler registered for ${type}`);
    return handler.handle(command);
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

module.exports = { CommandBus };
