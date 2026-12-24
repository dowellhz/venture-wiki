"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

class EntryCommand {
  constructor(payload = {}, deps = {}) {
    this.payload = payload || {};
    this.deps = deps || {};
    this.actor = this.resolveActor();
    this.timestamp = this.deps.now?.() || new Date().toISOString();
  }

  get name() {
    return this.constructor.name;
  }

  resolveActor() {
    return this.payload.actor || this.payload.reviewer || "当前用户";
  }

  async validate() {
    return { ok: true };
  }

  async execute() {
    throw new Error(`${this.name} must implement execute()`);
  }

  getAuditEvent() {
    return null;
  }
}

class EntryCommandExecutor {
  constructor({ appendAuditEvent = null, audit = null, logger = null } = {}) {
    this.audit = audit || createAuditRecorder(appendAuditEvent || (async () => {}));
    this.logger = logger || null;
  }

  async execute(command) {
    this.logger?.info?.("entry command start", {
      command: command.name,
      actor: command.actor
    });
    const validation = await command.validate();
    if (!validation?.ok) {
      this.logger?.warn?.("entry command validation failed", {
        command: command.name,
        error: validation?.error || ""
      });
      return validation;
    }
    try {
      const result = await command.execute();
      const event = command.getAuditEvent(result);
      if (event?.type) {
        await this.audit.record(event.type, {
          actor: command.actor,
          command: command.name,
          timestamp: command.timestamp,
          ...(event.detail || {})
        });
      }
      return result;
    } catch (error) {
      this.logger?.error?.("entry command failed", {
        command: command.name,
        error: error?.message || String(error || "")
      });
      return Result.fail(error?.message || String(error || "Entry command failed"));
    }
  }
}

function requirePayloadField(payload = {}, field, message = `${field} required`) {
  if (String(payload[field] || "").trim()) return { ok: true };
  return Result.fail(message);
}

module.exports = {
  EntryCommand,
  EntryCommandExecutor,
  requirePayloadField
};
