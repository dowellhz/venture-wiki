"use strict";

const { Result } = require("../shared/result.js");

const DECISIONS = new Set(["same_lane", "not_same_lane", "uncertain"]);

function createCompanySimilarityFeedbackService({
  repository = null,
  now = () => new Date().toISOString()
} = {}) {
  async function recordFeedback(payload = {}) {
    const refType = normalizeRefType(payload.refType);
    const pair = normalizePair(payload.entryId || payload.targetId, payload.candidateId);
    const decision = String(payload.decision || "").trim();
    if (!pair) return Result.fail("similarity feedback requires two different companies");
    if (!DECISIONS.has(decision)) return Result.fail("invalid similarity feedback decision");
    if (!repository?.upsertCompanySimilarityFeedback) return Result.fail("similarity feedback repository unavailable");
    try {
      return await repository.upsertCompanySimilarityFeedback({
        refType,
        companyAId: pair[0],
        companyBId: pair[1],
        decision,
        reason: String(payload.reason || "").trim().slice(0, 500),
        actor: String(payload.actor || "当前用户").trim(),
        updatedAt: now()
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function listFeedback(refType, entryId) {
    const id = String(entryId || "").trim();
    if (!id || !repository?.listCompanySimilarityFeedback) return [];
    try {
      return await repository.listCompanySimilarityFeedback({
        refType: normalizeRefType(refType),
        companyId: id
      });
    } catch {
      return [];
    }
  }

  return { recordFeedback, listFeedback };
}

function normalizePair(left = "", right = "") {
  const values = [left, right].map((value) => String(value || "").trim());
  if (!values[0] || !values[1] || values[0] === values[1]) return null;
  return values.sort((a, b) => a.localeCompare(b));
}

function normalizeRefType(value = "") {
  return String(value || "").trim() === "us_company" ? "us_company" : "wiki_entry";
}

module.exports = {
  DECISIONS,
  createCompanySimilarityFeedbackService,
  normalizePair
};
