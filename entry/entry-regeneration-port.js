"use strict";

const { Result } = require("../shared/result.js");

function createEntryRegenerationPort({ regenerateEntryDraft = null } = {}) {
  return {
    async regenerateForEvidence(message, context = {}) {
      if (typeof regenerateEntryDraft !== "function") {
        return Result.fail("Entry regeneration unavailable", { contentRetained: true });
      }
      return regenerateEntryDraft(message, context);
    }
  };
}

module.exports = {
  createEntryRegenerationPort
};
