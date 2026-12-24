"use strict";

const { EntryRepositoryPort } = require("../../core/ports/entry-repository-port.js");

class PostgresEntryRepository extends EntryRepositoryPort {
  constructor({ entryStore } = {}) {
    super();
    if (!entryStore || typeof entryStore !== "object") throw new Error("entryStore is required");
    this.entryStore = entryStore;
  }

  async findById(id) {
    return this.requireOperation("readById")(String(id || "").trim());
  }

  async save(entry = {}) {
    if (!entry.id) throw new Error("entry id required");
    return this.requireOperation("save")(entry);
  }

  async delete(id) {
    return this.requireOperation("delete")(String(id || "").trim());
  }

  async findAll(filter = {}) {
    return this.requireOperation("list")(filter);
  }

  requireOperation(name) {
    const operation = this.entryStore?.[name];
    if (typeof operation !== "function") throw new Error(`entryStore.${name} is required`);
    return operation.bind(this.entryStore);
  }
}

module.exports = { PostgresEntryRepository };
