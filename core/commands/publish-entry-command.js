"use strict";

class PublishEntryCommand {
  constructor({ entryId = "", actor = "system" } = {}) {
    this.type = PublishEntryCommand.type;
    this.entryId = String(entryId || "").trim();
    this.actor = String(actor || "system").trim() || "system";
  }

  static get type() {
    return "PublishEntryCommand";
  }
}

module.exports = { PublishEntryCommand };
