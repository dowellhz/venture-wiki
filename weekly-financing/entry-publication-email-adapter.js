"use strict";

const { Result } = require("../shared/result.js");

function createWeeklyFinancingPublicationEmailAdapter({ readEntry, sendExistingDigestEmail } = {}) {
  if (typeof readEntry !== "function") throw new Error("readEntry is required");
  if (typeof sendExistingDigestEmail !== "function") throw new Error("sendExistingDigestEmail is required");

  return async function deliverWeeklyFinancingPublication(message = {}) {
    const entryId = String(message.entryId || "").trim();
    if (!entryId) return Result.fail("entryId is required");
    const entry = await readEntry(entryId);
    const outputDir = String(entry?.weeklyFinancing?.outputDir || "").trim();
    if (!entry || entry.type !== "速递" || !outputDir) {
      return Result.ok({ skipped: true, reason: "not_weekly_financing_entry", entryId });
    }
    const result = await sendExistingDigestEmail({ outputDir, entryId, test: false });
    if (result?.ok === false) return Result.fail(result.error || "Weekly financing delivery failed", {
      entryId, outputDir, retained: true
    });
    return Result.ok({ entryId, outputDir, email: result?.email || result?.emailResult || result });
  };
}

module.exports = { createWeeklyFinancingPublicationEmailAdapter };
