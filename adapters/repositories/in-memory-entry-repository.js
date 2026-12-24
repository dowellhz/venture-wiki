"use strict";

const { EntryRepositoryPort } = require("../../core/ports/entry-repository-port.js");

class InMemoryEntryRepository extends EntryRepositoryPort {
  constructor(entries = []) {
    super();
    this.entries = new Map((entries || []).filter((entry) => entry?.id).map((entry) => [entry.id, { ...entry }]));
  }

  async findById(id) {
    const entry = this.entries.get(String(id || "").trim());
    return entry ? { ...entry, sections: { ...(entry.sections || {}) } } : null;
  }

  async save(entry = {}) {
    if (!entry.id) throw new Error("entry id required");
    this.entries.set(entry.id, { ...entry, sections: { ...(entry.sections || {}) } });
    return { ok: true, entryId: entry.id };
  }

  async delete(id) {
    return this.entries.delete(String(id || "").trim());
  }

  async findAll(filter = {}) {
    const type = String(filter.type || "").trim();
    return Array.from(this.entries.values()).filter((entry) => !type || entry.type === type).map((entry) => ({ ...entry }));
  }
}

module.exports = { InMemoryEntryRepository };
