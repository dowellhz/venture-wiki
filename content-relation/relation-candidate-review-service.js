"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { transitionRelationCandidate } = require("./relation-candidate-state-machine.js");
const { validateProjection } = require("./relation-projection-service.js");

function createRelationCandidateReviewService({
  repository,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function listCandidates(options = {}) {
    const candidates = await repository.listCandidates(options);
    return Result.ok({ candidates });
  }

  async function reviewCandidate(candidateId, action, options = {}) {
    const candidate = await repository.getCandidate(candidateId);
    if (!candidate?.id) return Result.fail("Relation candidate not found");
    if (candidate.ownerType === "wiki_entry" && !String(candidate.data?.ownerUpdatedAt || "").trim()) {
      return Result.fail("Relation candidate has no source snapshot", {
        code: "SOURCE_SNAPSHOT_MISSING"
      });
    }
    if (action === "confirm") {
      const proposal = candidate.proposedAssertion || {};
      const validation = validateProjection({
        nodes: proposal.nodes || [],
        assertions: proposal.assertion ? [proposal.assertion] : [],
        evidence: proposal.evidence || []
      });
      if (!proposal.assertion || validation.ok === false) {
        return Result.fail(validation.error || "Relation candidate is not resolved");
      }
    }
    const transition = transitionRelationCandidate(candidate, action, {
      actor: options.actor || "当前用户",
      at: now()
    });
    if (transition.ok === false) return transition;
    const result = await repository.reviewCandidate(candidate.id, {
      fromStatus: candidate.status,
      status: transition.status,
      reviewedBy: transition.reviewedBy,
      reviewedAt: transition.reviewedAt,
      acceptanceMode: options.acceptanceMode || "manual_confirmed"
    });
    await audit.record(`content_relation.candidate.${transition.status}`, {
      actor: transition.reviewedBy,
      candidateId: candidate.id,
      ownerType: candidate.ownerType,
      ownerId: candidate.ownerId,
      predicate: candidate.predicate,
      sourceRevision: candidate.sourceRevision,
      acceptanceMode: options.acceptanceMode || "manual_confirmed",
      autoReviewReason: options.autoReviewReason || "",
      ok: result.ok !== false,
      error: result.error || ""
    });
    return result;
  }

  return {
    listCandidates,
    reviewCandidate
  };
}

module.exports = {
  createRelationCandidateReviewService
};
