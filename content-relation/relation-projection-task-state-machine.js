"use strict";

const { Result } = require("../shared/result.js");

const TRANSITIONS = Object.freeze({
  pending: Object.freeze({ claim: "running" }),
  failed: Object.freeze({ retry: "pending", claim: "running" }),
  running: Object.freeze({ complete: "completed", fail: "failed", exhaust: "dead_letter" }),
  completed: Object.freeze({ enqueue: "pending" }),
  dead_letter: Object.freeze({ enqueue: "pending" })
});

function transitionProjectionTask(task = {}, action, meta = {}) {
  const current = String(task.status || "pending").trim();
  const next = TRANSITIONS[current]?.[String(action || "").trim()];
  if (!next) return Result.fail(`relation projection task cannot ${action || "transition"} from ${current}`);
  return Result.ok({
    ...task,
    status: next,
    attempts: action === "claim" ? Number(task.attempts || 0) + 1 : Number(task.attempts || 0),
    error: action === "complete" ? "" : String(meta.error || task.error || ""),
    nextAttemptAt: meta.nextAttemptAt || null,
    updatedAt: meta.at || new Date().toISOString()
  });
}

module.exports = {
  TRANSITIONS,
  transitionProjectionTask
};
