"use strict";

function createMessageClaimService({ cache } = {}) {
  if (!cache?.has || !cache?.set) throw new Error("message claim cache is required");
  return {
    claim(messageId) {
      const key = String(messageId || "").trim();
      if (!key) return true;
      if (cache.has(key)) return false;
      cache.set(key, true);
      return true;
    }
  };
}

module.exports = { createMessageClaimService };
