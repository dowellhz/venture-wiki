"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createRelationCandidateReviewService
} = require("../content-relation/relation-candidate-review-service.js");
const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../content-relation/relation-model.js");

test("candidate review validates proposal and advances through repository", async () => {
  const report = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "report_1",
    label: "报告"
  });
  const technology = createConceptNode({ displayType: "technology", label: "世界模型" });
  const assertion = createAssertion({
    subjectNodeId: report.id,
    predicate: "report_mentions_technology",
    objectNodeId: technology.id,
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "ai_relation_extraction_v1",
    sourceRevision: "rev_1",
    trustTier: "extracted",
    acceptanceMode: "pending_review"
  });
  const candidate = {
    id: "candidate_1",
    ownerType: "wiki_entry",
    ownerId: "report_1",
    predicate: assertion.predicate,
    status: "pending",
    sourceRevision: "rev_1",
    data: { ownerUpdatedAt: "2026-07-16T08:00:00.000Z" },
    proposedAssertion: {
      nodes: [report, technology],
      assertion,
      evidence: [createEvidence({
        assertionId: assertion.id,
        evidenceType: "entry_section",
        entryId: "report_1",
        section: "正文",
        quote: "世界模型"
      })]
    }
  };
  const reviews = [];
  const audits = [];
  const service = createRelationCandidateReviewService({
    repository: {
      getCandidate: async () => candidate,
      reviewCandidate: async (id, transition) => {
        reviews.push({ id, transition });
        return Result.ok({ candidate: { ...candidate, status: transition.status } });
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-16T09:00:00.000Z"
  });

  const result = await service.reviewCandidate("candidate_1", "confirm", {
    actor: "关系自动审核",
    acceptanceMode: "auto_accepted",
    autoReviewReason: "置信度与证据达到门槛"
  });

  assert.equal(result.candidate.status, "confirmed");
  assert.equal(reviews[0].transition.reviewedBy, "关系自动审核");
  assert.equal(reviews[0].transition.acceptanceMode, "auto_accepted");
  assert.equal(audits[0].type, "content_relation.candidate.confirmed");
  assert.equal(audits[0].detail.autoReviewReason, "置信度与证据达到门槛");
});

test("candidate review rejects candidates without a source snapshot", async () => {
  const service = createRelationCandidateReviewService({
    repository: {
      getCandidate: async () => ({
        id: "candidate_1",
        ownerType: "wiki_entry",
        ownerId: "report_1",
        status: "pending",
        data: {}
      })
    }
  });

  const result = await service.reviewCandidate("candidate_1", "reject");

  assert.equal(result.ok, false);
  assert.equal(result.code, "SOURCE_SNAPSHOT_MISSING");
  assert.match(result.error, /source snapshot/);
});
