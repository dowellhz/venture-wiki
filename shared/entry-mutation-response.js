"use strict";

function wantsCompactEntryMutationResponse(payload = {}) {
  return String(payload?.responseMode || "").trim().toLowerCase() === "compact";
}

module.exports = {
  wantsCompactEntryMutationResponse
};
