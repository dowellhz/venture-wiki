"use strict";

class AuditServicePort {
  async record() {
    throw new Error("AuditServicePort.record must be implemented");
  }
}

module.exports = { AuditServicePort };
