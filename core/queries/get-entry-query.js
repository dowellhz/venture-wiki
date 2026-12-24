"use strict";

class GetEntryQuery {
  constructor({ entryId = "" } = {}) {
    this.type = GetEntryQuery.type;
    this.entryId = String(entryId || "").trim();
  }

  static get type() {
    return "GetEntryQuery";
  }
}

module.exports = { GetEntryQuery };
