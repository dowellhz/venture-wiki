"use strict";

const { deterministicId, normalizeKey, normalizeToken } = require("./relation-model.js");

function createRelationCandidate({
  ownerType,
  ownerId,
  projectorKey,
  sourceRevision,
  predicate,
  objectLabel,
  candidateType = "extracted_relation",
  identityKey = "",
  proposedAssertion = null,
  resolutionCandidates = [],
  reason = "",
  createdBy = "",
  data = {}
} = {}) {
  const identity = [
    normalizeToken(ownerType),
    String(ownerId || "").trim(),
    normalizeToken(projectorKey),
    String(sourceRevision || "").trim(),
    normalizeToken(predicate),
    normalizeKey(identityKey || objectLabel)
  ];
  if (identity.some((value) => !value)) throw new Error("relation candidate identity is incomplete");
  return {
    id: deterministicId("crc", identity.join(":")),
    ownerType: identity[0],
    ownerId: identity[1],
    projectorKey: identity[2],
    sourceRevision: identity[3],
    predicate: identity[4],
    candidateType: normalizeToken(candidateType) || "extracted_relation",
    proposedAssertion,
    resolutionCandidates: Array.isArray(resolutionCandidates) ? resolutionCandidates : [],
    status: "pending",
    reason: String(reason || "").trim(),
    createdBy: String(createdBy || "").trim(),
    reviewedBy: "",
    reviewedAt: null,
    data: {
      objectLabel: String(objectLabel || "").trim(),
      ...(data && typeof data === "object" ? data : {})
    }
  };
}

module.exports = {
  createRelationCandidate
};
