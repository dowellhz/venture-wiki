"use strict";

const { Result } = require("../../shared/result.js");

const COMMAND_DISPOSITIONS = Object.freeze({
  COMPLETED: "completed",
  ACCEPTED: "accepted",
  SKIPPED: "skipped",
  CONFLICT: "conflict",
  RETRYABLE_FAILURE: "retryable_failure",
  MANUAL_REVIEW_REQUIRED: "manual_review_required"
});

const SUCCESS_DISPOSITIONS = new Set([
  COMMAND_DISPOSITIONS.COMPLETED,
  COMMAND_DISPOSITIONS.ACCEPTED,
  COMMAND_DISPOSITIONS.SKIPPED
]);

function commandResult(disposition, payload = {}) {
  if (!Object.values(COMMAND_DISPOSITIONS).includes(disposition)) {
    throw new Error(`Unsupported command disposition "${String(disposition || "")}"`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Command result payload must be an object");
  }
  const resultPayload = { ...payload, disposition };
  if (SUCCESS_DISPOSITIONS.has(disposition)) return Result.ok(resultPayload);
  return Result.fail(payload.error || disposition, resultPayload);
}

module.exports = { COMMAND_DISPOSITIONS, commandResult };
