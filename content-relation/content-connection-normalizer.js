"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("./relation-model.js");
const { createRelationCandidate } = require("./relation-candidate-model.js");
const { getPredicateDefinition } = require("./relation-predicate-registry.js");
const { findMaterialQuote } = require("./content-connection-entry-material.js");

function normalizeContentConnectionPlans({
  owner,
  candidates = [],
  plans = [],
  sourceRevision,
  plannerKey,
  plannerVersion,
  model = "",
  actor = ""
} = {}) {
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const subjectNode = createCanonicalNode({
    displayType: owner.displayType,
    canonicalRefType: "wiki_entry",
    canonicalRefId: owner.entryId,
    label: owner.title || owner.entryId
  });
  const seen = new Set();
  const normalized = [];
  for (const rawPlan of (Array.isArray(plans) ? plans : []).slice(0, 20)) {
    const targetEntryId = cleanText(rawPlan?.targetEntryId, 160);
    const predicate = cleanText(rawPlan?.predicate, 100);
    const target = candidateById.get(targetEntryId);
    const definition = getPredicateDefinition(predicate);
    const key = `${predicate}:${targetEntryId}`;
    if (!target || seen.has(key) || !definition?.allowsPlannerSelection) continue;
    if (!definition.subjectTypes.includes(owner.displayType)
      || !definition.objectTypes.includes(target.material?.displayType)) continue;
    const sourceSection = cleanText(rawPlan.sourceSection, 120);
    const sourceQuote = cleanText(rawPlan.sourceQuote, 600);
    const targetSection = cleanText(rawPlan.targetSection, 120);
    const targetQuote = cleanText(rawPlan.targetQuote, 600);
    const reason = cleanText(rawPlan.reason, 400);
    if (!findMaterialQuote(owner, sourceSection, sourceQuote)
      || !findMaterialQuote(target.material, targetSection, targetQuote)
      || !isSpecificReason(reason)) continue;
    seen.add(key);
    normalized.push(buildCandidate({
      actor,
      definition,
      model,
      owner,
      plannerKey,
      plannerVersion,
      predicate,
      rawPlan,
      reason,
      sourceQuote,
      sourceRevision,
      sourceSection,
      subjectNode,
      target,
      targetEntryId,
      targetQuote,
      targetSection
    }));
    if (normalized.length >= 5) break;
  }
  return normalized;
}

function buildCandidate(input) {
  const objectNode = createCanonicalNode({
    displayType: input.target.material.displayType,
    canonicalRefType: "wiki_entry",
    canonicalRefId: input.targetEntryId,
    label: input.target.title || input.targetEntryId
  });
  const assertion = createAssertion({
    subjectNodeId: input.subjectNode.id,
    predicate: input.predicate,
    objectNodeId: objectNode.id,
    ownerType: "wiki_entry",
    ownerId: input.owner.entryId,
    projectorKey: input.plannerKey,
    sourceRevision: input.sourceRevision,
    trustTier: "extracted",
    acceptanceMode: "pending_review",
    confidence: normalizeConfidence(input.rawPlan.confidence),
    extractorVersion: input.plannerVersion,
    data: {
      relationClass: input.definition.relationClass,
      reason: input.reason,
      sourceEntryRevision: input.sourceRevision,
      targetEntryRevision: targetRevision(input.target),
      plannerVersion: input.plannerVersion,
      selectionMethod: "ai_content_audit",
      retrievalMethods: input.target.retrievalMethods || [],
      retrievalRanks: input.target.rrfRanks || {}
    }
  });
  const evidence = [
    createEvidence({
      assertionId: assertion.id,
      evidenceType: "entry_section",
      entryId: input.owner.entryId,
      section: input.sourceSection,
      quote: input.sourceQuote,
      contentHash: input.sourceRevision,
      sourceStrength: "entry_content",
      data: { side: "source", reason: input.reason }
    }),
    createEvidence({
      assertionId: assertion.id,
      evidenceType: "entry_section",
      entryId: input.targetEntryId,
      section: input.targetSection,
      quote: input.targetQuote,
      contentHash: targetRevision(input.target),
      sourceStrength: "entry_content",
      data: { side: "target", reason: input.reason }
    })
  ];
  return createRelationCandidate({
    ownerType: "wiki_entry",
    ownerId: input.owner.entryId,
    projectorKey: input.plannerKey,
    sourceRevision: input.sourceRevision,
    predicate: input.predicate,
    objectLabel: input.target.title || input.targetEntryId,
    identityKey: input.targetEntryId,
    candidateType: "editorial_connection",
    proposedAssertion: {
      nodes: [input.subjectNode, objectNode],
      assertion,
      evidence
    },
    reason: input.reason,
    createdBy: input.actor,
    data: {
      model: input.model,
      ownerUpdatedAt: input.owner.updatedAt,
      targetEntryId: input.targetEntryId,
      targetUpdatedAt: snapshotTime(input.target.updatedAt || input.target.material?.updatedAt),
      targetRevision: targetRevision(input.target),
      evidenceCount: evidence.length
    }
  });
}

function targetRevision(target = {}) {
  return String(target.contentHash || target.material?.contentHash || target.material?.updatedAt || "").trim();
}

function snapshotTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "").trim() : date.toISOString();
}

function isSpecificReason(reason) {
  return reason.length >= 8 && !["相关", "内容相关", "主题相似", "相似内容"].includes(reason);
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function cleanText(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

module.exports = {
  normalizeContentConnectionPlans
};
