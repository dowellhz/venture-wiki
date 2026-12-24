"use strict";

const { Result } = require("../shared/result.js");

function createCompanyEntryRemediationStateService({
  readEntry,
  writeEntry,
  updateAutoRemediationState = null,
  now = () => new Date().toISOString(),
  baseDelayHours = 6,
  maxDelayHours = 168
} = {}) {
  if (typeof readEntry !== "function") throw new TypeError("readEntry is required");
  if (typeof writeEntry !== "function" && typeof updateAutoRemediationState !== "function") {
    throw new TypeError("writeEntry or updateAutoRemediationState is required");
  }

  async function deferEntryRemediation({
    entryId,
    draftId = "",
    attempts = 1,
    reason = "",
    remediationPlan = null
  } = {}) {
    try {
      const entry = await readEntry(entryId);
      if (!entry) return Result.fail("Entry not found", { entryId, status: "failed" });
      const updatedAt = now();
      const delayHours = Math.min(
        maxDelayHours,
        baseDelayHours * (2 ** Math.max(0, Number(attempts || 1) - 1))
      );
      const nextRetryAt = new Date(
        Date.parse(updatedAt) + delayHours * 60 * 60 * 1000
      ).toISOString();
      const autoRemediation = {
        status: "scheduled",
        reason,
        attempts: Number(attempts || 1),
        draftId,
        remediationPlan,
        nextRetryAt,
        updatedAt
      };
      const written = await writeRemediationState(entry, autoRemediation);
      if (written?.ok === false) {
        return Result.fail(written.error || "Entry remediation schedule write failed", {
          entryId,
          status: "failed"
        });
      }
      return Result.ok({
        entryId,
        status: "scheduled",
        nextRetryAt
      });
    } catch (error) {
      return Result.fail(error, { entryId, status: "failed" });
    }
  }

  async function completeEntryRemediation({
    entryId,
    attempts = 0,
    remediationPlan = null,
    remainingTargetFields = []
  } = {}) {
    const unresolvedFields = uniqueStrings(remainingTargetFields);
    return updateRemediationState(entryId, (current, updatedAt) => ({
      ...current,
      status: unresolvedFields.length ? "completed_with_warnings" : "completed",
      attempts: Number(attempts || current.attempts || 0),
      remediationPlan: remediationPlan || current.remediationPlan || null,
      remainingTargetFields: unresolvedFields,
      nextRetryAt: "",
      completedAt: updatedAt,
      updatedAt
    }));
  }

  async function exhaustEntryRemediation({
    entryId,
    deferredCycle = 0,
    nextRetryAt = ""
  } = {}) {
    return updateRemediationState(entryId, (current, updatedAt) => ({
      ...current,
      status: "retry_exhausted",
      deferredCycle: Number(deferredCycle || 0),
      lastSuggestedRetryAt: nextRetryAt || current.nextRetryAt || "",
      nextRetryAt: "",
      updatedAt
    }));
  }

  async function updateRemediationState(entryId, buildState) {
    try {
      const entry = await readEntry(entryId);
      if (!entry) return Result.fail("Entry not found", { entryId, status: "failed" });
      entry.autoRemediation = buildState(entry.autoRemediation || {}, now());
      const written = await writeRemediationState(entry, entry.autoRemediation);
      if (written?.ok === false) {
        return Result.fail(written.error || "Entry remediation state write failed", {
          entryId,
          status: "failed"
        });
      }
      return Result.ok({
        entryId,
        status: entry.autoRemediation.status,
        autoRemediation: entry.autoRemediation
      });
    } catch (error) {
      return Result.fail(error, { entryId, status: "failed" });
    }
  }

  function writeRemediationState(entry, autoRemediation) {
    if (typeof updateAutoRemediationState === "function") {
      return updateAutoRemediationState(entry.id, autoRemediation, {
        owner: "company.auto_remediation"
      });
    }
    entry.autoRemediation = autoRemediation;
    return writeEntry(entry);
  }

  return {
    completeEntryRemediation,
    deferEntryRemediation,
    exhaustEntryRemediation
  };
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  createCompanyEntryRemediationStateService
};
