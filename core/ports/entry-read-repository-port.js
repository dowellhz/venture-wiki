"use strict";

class EntryReadRepositoryPort {
  async findById() {
    throw new Error("EntryReadRepositoryPort.findById must be implemented");
  }

  async findSummaries() {
    throw new Error("EntryReadRepositoryPort.findSummaries must be implemented");
  }
}

module.exports = { EntryReadRepositoryPort };
