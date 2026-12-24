"use strict";

const { EntryReadRepositoryPort } = require("../../core/ports/entry-read-repository-port.js");

class InMemoryEntryReadRepository extends EntryReadRepositoryPort {
  constructor(entries = []) {
    super();
    this.entries = new Map((entries || []).filter((entry) => entry?.id).map((entry) => [entry.id, cloneEntry(entry)]));
  }

  async findById(id) {
    const entry = this.entries.get(String(id || "").trim());
    return entry ? cloneEntry(entry) : null;
  }

  async findSummaries(filter = {}) {
    const type = String(filter.type || "").trim();
    return Array.from(this.entries.values())
      .filter((entry) => !type || entry.type === type)
      .map((entry) => ({
        id: entry.id,
        title: entry.title || "",
        type: entry.type || "",
        status: entry.status || "",
        updatedAt: entry.updatedAt || ""
      }));
  }
}

function cloneEntry(entry = {}) {
  return {
    ...entry,
    sections: { ...(entry.sections || {}) }
  };
}

module.exports = { InMemoryEntryReadRepository };
