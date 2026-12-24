"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  assessRelationCandidate,
  createRelationCandidateAutoReviewService
} = require("../content-relation/relation-candidate-auto-review-service.js");
const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../content-relation/relation-model.js");
const { Result } = require("../shared/result.js");

test("auto review confirms an ordinary resolved relation with strong evidence", () => {
  const candidate = buildCandidate({
    predicate: "company_uses_technology",
    confidence: 0.9,
    evidenceCount: 1
  });

  assert.deepEqual(assessRelationCandidate(candidate), {
    action: "confirm",
    reason: "AI 置信度 90%，证据 1 条"
  });
});

test("auto review requires two unique evidence records for high-risk relations", () => {
  const candidate = buildCandidate({
    predicate: "company_competes_with_company",
    confidence: 0.98,
    evidenceCount: 1
  });
  candidate.proposedAssertion.evidence.push({
    ...candidate.proposedAssertion.evidence[0],
    id: "duplicate_evidence"
  });

  assert.deepEqual(assessRelationCandidate(candidate), {
    action: "reject",
    reason: "证据不足，需要至少 2 条"
  });

  const supported = buildCandidate({
    predicate: "company_competes_with_company",
    confidence: 0.95,
    evidenceCount: 2
  });
  assert.equal(assessRelationCandidate(supported).action, "confirm");
});

test("auto review rejects unresolved candidates", () => {
  const candidate = buildCandidate({
    predicate: "company_uses_technology",
    confidence: 1,
    evidenceCount: 1
  });
  candidate.proposedAssertion.assertion = null;

  assert.deepEqual(assessRelationCandidate(candidate), {
    action: "reject",
    reason: "实体未唯一解析"
  });
});

test("auto review retains contradiction candidates for manual verification", () => {
  const candidate = buildEditorialCandidate("content_contradicts_content");

  assert.deepEqual(assessRelationCandidate(candidate), {
    action: "skip",
    reason: "矛盾关系必须人工核验"
  });
});

test("auto review requires evidence from both content snapshots for editorial relations", () => {
  const candidate = buildEditorialCandidate("content_updates_content");
  candidate.proposedAssertion.evidence.pop();

  assert.deepEqual(assessRelationCandidate(candidate), {
    action: "reject",
    reason: "证据不足，需要至少 2 条"
  });
  assert.equal(assessRelationCandidate(buildEditorialCandidate("content_updates_content")).action, "confirm");
});

test("auto review drains pending candidates and rejects stale confirmations", async () => {
  const candidates = [
    buildCandidate({
      id: "candidate_confirm",
      predicate: "company_uses_technology",
      confidence: 0.96,
      evidenceCount: 1
    }),
    buildCandidate({
      id: "candidate_reject",
      predicate: "company_has_customer",
      confidence: 0.96,
      evidenceCount: 1
    }),
    buildCandidate({
      id: "candidate_stale",
      predicate: "company_offers_product",
      confidence: 0.96,
      evidenceCount: 1
    })
  ];
  const reviews = [];
  const listOptions = [];
  const service = createRelationCandidateAutoReviewService({
    repository: {
      listCandidates: async (options) => {
        listOptions.push(options);
        return candidates;
      }
    },
    reviewCandidate: async (candidateId, action, options) => {
      reviews.push({ candidateId, action, options });
      if (candidateId === "candidate_stale" && action === "confirm") {
        return Result.fail("stale", { code: "SOURCE_SNAPSHOT_STALE" });
      }
      return Result.ok();
    }
  });

  const result = await service.reviewPending({
    ownerType: "wiki_entry",
    ownerId: "company_1",
    projectorKey: "ai_relation_extraction_v1"
  });

  assert.deepEqual(
    {
      processed: result.processed,
      confirmed: result.confirmed,
      rejected: result.rejected,
      stale: result.stale,
      failed: result.failed
    },
    { processed: 3, confirmed: 1, rejected: 1, stale: 1, failed: 0 }
  );
  assert.equal(listOptions[0].ownerType, "wiki_entry");
  assert.equal(listOptions[0].ownerId, "company_1");
  assert.equal(listOptions[0].projectorKey, "ai_relation_extraction_v1");
  assert.equal(reviews[0].options.acceptanceMode, "auto_accepted");
  assert.deepEqual(
    reviews.filter((item) => item.candidateId === "candidate_stale").map((item) => item.action),
    ["confirm", "reject"]
  );
  assert.equal(reviews.at(-1).options.autoReviewReason, "来源快照已过期");
});

function buildCandidate({
  id = "candidate_1",
  predicate,
  confidence,
  evidenceCount
}) {
  const company = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "company_1",
    label: "示例公司"
  });
  const object = predicate === "company_competes_with_company"
    || predicate === "company_has_customer"
    ? createCanonicalNode({
      displayType: "company",
      canonicalRefType: "wiki_entry",
      canonicalRefId: "company_2",
      label: "目标公司"
    })
    : createConceptNode({
      displayType: predicate === "company_offers_product" ? "product" : "technology",
      label: predicate === "company_offers_product" ? "示例产品" : "示例技术"
    });
  const assertion = createAssertion({
    subjectNodeId: company.id,
    predicate,
    objectNodeId: object.id,
    ownerType: "wiki_entry",
    ownerId: "company_1",
    projectorKey: "ai_relation_extraction_v1",
    sourceRevision: "revision_1",
    trustTier: "extracted",
    acceptanceMode: "pending_review",
    confidence
  });
  const evidence = Array.from({ length: evidenceCount }, (_, index) => createEvidence({
    assertionId: assertion.id,
    evidenceType: "entry_section",
    entryId: "company_1",
    section: `栏目 ${index + 1}`,
    quote: `可核验原文 ${index + 1}`,
    contentHash: `content_hash_${index + 1}`
  }));
  return {
    id,
    ownerType: "wiki_entry",
    ownerId: "company_1",
    predicate,
    status: "pending",
    proposedAssertion: {
      nodes: [company, object],
      assertion,
      evidence
    }
  };
}

function buildEditorialCandidate(predicate) {
  const source = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "report_1",
    label: "来源报告"
  });
  const target = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "report_2",
    label: "目标报告"
  });
  const assertion = createAssertion({
    subjectNodeId: source.id,
    predicate,
    objectNodeId: target.id,
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "content_connection_planner_v1",
    sourceRevision: "source_hash",
    trustTier: "extracted",
    acceptanceMode: "pending_review",
    confidence: 0.96,
    data: { relationClass: "editorial" }
  });
  return {
    id: "editorial_candidate",
    status: "pending",
    proposedAssertion: {
      nodes: [source, target],
      assertion,
      evidence: [
        createEvidence({
          assertionId: assertion.id,
          evidenceType: "entry_section",
          entryId: "report_1",
          section: "判断",
          quote: "来源证据",
          contentHash: "source_hash",
          data: { side: "source" }
        }),
        createEvidence({
          assertionId: assertion.id,
          evidenceType: "entry_section",
          entryId: "report_2",
          section: "判断",
          quote: "目标证据",
          contentHash: "target_hash",
          data: { side: "target" }
        })
      ]
    }
  };
}
