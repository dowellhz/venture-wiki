"use strict";

const { Result } = require("../shared/result.js");
const { candidateRevision } = require("./candidate-aggregate.js");

function createUsCompanyCandidateSnapshotRepository({ readRadarState, writeRadarState } = {}) {
  async function findById(candidateId) {
    const radar = await readRadarState();
    return (Array.isArray(radar.candidates) ? radar.candidates : [])
      .find((candidate) => candidate.id === candidateId) || null;
  }

  async function save(candidate, { expectedRevision, allowCreate = false } = {}) {
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const index = candidates.findIndex((item) => item.id === candidate.id);
    if (index < 0) {
      if (!allowCreate) return Result.fail("未找到候选");
      if (expectedRevision !== undefined && Number(expectedRevision) !== 0) {
        return revisionConflict(candidate.id, expectedRevision, 0);
      }
      const next = { ...candidate, workflowRevision: Math.max(1, candidateRevision(candidate)) };
      await writeRadarState({
        ...radar,
        candidates: [...candidates, next],
        updatedAt: next.updatedAt
      });
      return Result.ok({ candidate: next, previousRevision: 0, revision: candidateRevision(next) });
    }
    const actualRevision = candidateRevision(candidates[index]);
    if (expectedRevision !== undefined && Number(expectedRevision) !== actualRevision) {
      return revisionConflict(candidate.id, expectedRevision, actualRevision);
    }
    const nextCandidates = [...candidates];
    nextCandidates[index] = candidate;
    await writeRadarState({ ...radar, candidates: nextCandidates, updatedAt: candidate.updatedAt });
    return Result.ok({ candidate, previousRevision: actualRevision, revision: candidateRevision(candidate) });
  }

  return { findById, save };
}

function revisionConflict(candidateId, expectedRevision, actualRevision) {
  return Result.fail("US candidate revision conflict", {
    code: "US_CANDIDATE_REVISION_CONFLICT",
    candidateId,
    expectedRevision: Number(expectedRevision),
    actualRevision,
    staleWriteRejected: true
  });
}

module.exports = { createUsCompanyCandidateSnapshotRepository };
