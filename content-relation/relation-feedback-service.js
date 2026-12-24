"use strict";

const { Result } = require("../shared/result.js");

const DECISIONS = new Set(["confirm", "dispute", "uncertain"]);

function createRelationFeedbackService({
  repository = null,
  id = () => `relation_feedback_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  now = () => new Date().toISOString()
} = {}) {
  async function record(payload = {}) {
    const relationId = String(payload.relationId || "").trim();
    const ownerRefType = String(payload.ownerRefType || "").trim();
    const ownerRefId = String(payload.ownerRefId || "").trim();
    const decision = String(payload.decision || "").trim();
    if (!relationId || !ownerRefType || !ownerRefId) return Result.fail("relation feedback target required");
    if (!DECISIONS.has(decision)) return Result.fail("invalid relation feedback decision");
    if (!repository?.upsertRelationFeedback) return Result.fail("relation feedback repository unavailable");
    const timestamp = now();
    try {
      return await repository.upsertRelationFeedback({
        id: id(),
        relationId,
        ownerRefType,
        ownerRefId,
        decision,
        reason: String(payload.reason || "").trim().slice(0, 500),
        actor: String(payload.actor || "当前用户").trim(),
        status: decision === "dispute" ? "pending" : "recorded",
        createdAt: timestamp,
        updatedAt: timestamp
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function list(options = {}) {
    if (!repository?.listRelationFeedback) return [];
    try {
      return await repository.listRelationFeedback(options);
    } catch {
      return [];
    }
  }

  return { record, list };
}

module.exports = {
  DECISIONS,
  createRelationFeedbackService
};
