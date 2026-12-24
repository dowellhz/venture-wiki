"use strict";

class EntryRepositoryPort {
  async findById() {
    throw new Error("EntryRepositoryPort.findById must be implemented");
  }

  async save() {
    throw new Error("EntryRepositoryPort.save must be implemented");
  }

  async delete() {
    throw new Error("EntryRepositoryPort.delete must be implemented");
  }

  async findAll() {
    throw new Error("EntryRepositoryPort.findAll must be implemented");
  }
}

module.exports = { EntryRepositoryPort };
