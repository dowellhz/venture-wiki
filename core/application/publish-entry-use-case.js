"use strict";

const { Entry } = require("../domain/entry.js");
const { Result } = require("../../shared/result.js");

class PublishEntryUseCase {
  constructor({ entryRepository, auditService = null, now = () => new Date().toISOString() } = {}) {
    if (!entryRepository?.findById || !entryRepository?.save) throw new Error("entryRepository port is required");
    this.entryRepository = entryRepository;
    this.auditService = auditService;
    this.now = now;
  }

  async execute({ entryId = "", actor = "system" } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required");
    const current = await this.entryRepository.findById(id);
    if (!current) return Result.fail("Entry not found");
    const entry = Entry.from(current).publish({ now: this.now });
    await this.entryRepository.save(entry.toJSON());
    await this.auditService?.record?.({
      type: "entry.published",
      entryId: entry.id,
      actor,
      publishedAt: entry.publishedAt
    });
    return { ok: true, entryId: entry.id };
  }
}

module.exports = { PublishEntryUseCase };
