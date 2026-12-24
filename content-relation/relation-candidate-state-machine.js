"use strict";

const { Result } = require("../shared/result.js");

const TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    confirm: "confirmed",
    reject: "rejected",
    supersede: "superseded"
  }),
  confirmed: Object.freeze({
    revoke: "revoked"
  })
});

function transitionRelationCandidate(candidate = {}, action, meta = {}) {
  const current = String(candidate.status || "pending").trim();
  const next = TRANSITIONS[current]?.[String(action || "").trim()];
  if (!next) return Result.fail(`relation candidate cannot ${action || "transition"} from ${current}`);
  return Result.ok({
    ...candidate,
    status: next,
    reviewedBy: meta.actor || candidate.reviewedBy || "",
    reviewedAt: meta.at || new Date().toISOString()
  });
}

module.exports = {
  TRANSITIONS,
  transitionRelationCandidate
};
