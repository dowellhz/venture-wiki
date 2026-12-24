"use strict";

const { PublishEntryUseCase } = require("./publish-entry-use-case.js");

class PublishEntryCommandHandler {
  constructor({ useCase = null, entryRepository = null, auditService = null, now = undefined } = {}) {
    this.useCase = useCase || new PublishEntryUseCase({ entryRepository, auditService, now });
  }

  async handle(command = {}) {
    return this.useCase.execute({
      entryId: command.entryId,
      actor: command.actor
    });
  }
}

module.exports = { PublishEntryCommandHandler };
