"use strict";

const { Result } = require("../../shared/result.js");

class GetEntryQueryHandler {
  constructor({ entryReadRepository } = {}) {
    if (!entryReadRepository?.findById) throw new Error("entryReadRepository port is required");
    this.entryReadRepository = entryReadRepository;
  }

  async handle(query = {}) {
    const entryId = String(query.entryId || "").trim();
    if (!entryId) return Result.fail("entryId required");
    const entry = await this.entryReadRepository.findById(entryId);
    if (!entry) return Result.fail("Entry not found");
    return Result.ok({ entry });
  }
}

module.exports = { GetEntryQueryHandler };
