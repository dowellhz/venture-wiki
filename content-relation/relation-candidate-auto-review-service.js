"use strict";

const { Result } = require("../shared/result.js");
const { validateProjection } = require("./relation-projection-service.js");

const HIGH_RISK_PREDICATES = new Set([
  "company_competes_with_company",
  "company_has_customer"
]);
const MANUAL_ONLY_PREDICATES = new Set(["content_contradicts_content"]);

function createRelationCandidateAutoReviewService({
  repository,
  reviewCandidate,
  actor = "关系自动审核"
} = {}) {
  async function reviewPending(options = {}) {
    if (!repository?.listCandidates || typeof reviewCandidate !== "function") {
      return Result.fail("Relation candidate auto review is unavailable");
    }
    const candidates = await repository.listCandidates({
      status: "pending",
      ownerType: String(options.ownerType || "").trim(),
      ownerId: String(options.ownerId || "").trim(),
      projectorKey: String(options.projectorKey || "").trim(),
      excludePredicates: Array.from(MANUAL_ONLY_PREDICATES),
      limit: Math.max(1, Math.min(Number(options.limit || 200), 200))
    });
    const summary = {
      processed: 0,
      confirmed: 0,
      rejected: 0,
      stale: 0,
      skipped: 0,
      failed: 0
    };
    for (const candidate of candidates) {
      const decision = assessRelationCandidate(candidate, options);
      if (decision.action === "skip") {
        summary.processed += 1;
        summary.skipped += 1;
        continue;
      }
      let action = decision.action;
      let result = await reviewCandidate(candidate.id, action, {
        actor,
        acceptanceMode: "auto_accepted",
        autoReviewReason: decision.reason
      });
      let stale = false;
      if (action === "confirm" && [
        "SOURCE_SNAPSHOT_STALE",
        "TARGET_SNAPSHOT_STALE"
      ].includes(result?.code)) {
        stale = true;
        const staleReason = result.code === "TARGET_SNAPSHOT_STALE"
          ? "目标快照已过期"
          : "来源快照已过期";
        action = "reject";
        result = await reviewCandidate(candidate.id, action, {
          actor,
          acceptanceMode: "auto_accepted",
          autoReviewReason: staleReason
        });
      }
      summary.processed += 1;
      if (result?.ok === false) summary.failed += 1;
      else if (stale) summary.stale += 1;
      else if (action === "confirm") summary.confirmed += 1;
      else summary.rejected += 1;
    }
    return Result.ok(summary);
  }

  return { reviewPending };
}

function assessRelationCandidate(candidate = {}, options = {}) {
  const proposal = candidate.proposedAssertion || {};
  const assertion = proposal.assertion || null;
  const evidence = uniqueEvidence(Array.isArray(proposal.evidence)
    ? proposal.evidence.filter(hasVerifiableEvidence)
    : []);
  if (!assertion?.id) return reject("实体未唯一解析");
  if (MANUAL_ONLY_PREDICATES.has(assertion.predicate)) {
    return { action: "skip", reason: "矛盾关系必须人工核验" };
  }
  const validation = validateProjection({
    nodes: proposal.nodes || [],
    assertions: [assertion],
    evidence
  });
  if (validation.ok === false) return reject(validation.error || "关系结构校验失败");
  const highRisk = HIGH_RISK_PREDICATES.has(assertion.predicate);
  const confidenceThreshold = highRisk
    ? Number(options.highRiskConfidence || 0.95)
    : Number(options.confidence || 0.9);
  const editorial = String(assertion.data?.relationClass || "").trim() === "editorial";
  const minimumEvidence = highRisk || editorial ? 2 : 1;
  if (evidence.length < minimumEvidence) return reject(`证据不足，需要至少 ${minimumEvidence} 条`);
  if (Number(assertion.confidence || 0) < confidenceThreshold) {
    return reject(`置信度低于 ${Math.round(confidenceThreshold * 100)}%`);
  }
  return {
    action: "confirm",
    reason: `AI 置信度 ${Math.round(Number(assertion.confidence || 0) * 100)}%，证据 ${evidence.length} 条`
  };
}

function uniqueEvidence(evidence = []) {
  const seen = new Set();
  return evidence.filter((item) => {
    const key = [
      item.entryId,
      item.section,
      item.quote,
      item.contentHash
    ].map((value) => String(value || "").trim()).join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function hasVerifiableEvidence(evidence = {}) {
  return Boolean(
    String(evidence.entryId || "").trim()
    && String(evidence.section || "").trim()
    && String(evidence.quote || "").trim()
    && String(evidence.contentHash || "").trim()
  );
}

function reject(reason) {
  return { action: "reject", reason };
}

module.exports = {
  HIGH_RISK_PREDICATES,
  MANUAL_ONLY_PREDICATES,
  assessRelationCandidate,
  createRelationCandidateAutoReviewService,
  uniqueEvidence
};
