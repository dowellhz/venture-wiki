"use strict";
const SEMANTIC_REVIEW_CATEGORIES = new Set(["thin_ceo_profile", "stale_claim", "cross_page_contradiction"]);
const SEMANTIC_REVIEW_STATUSES = new Set(["resolved", "remaining", "insufficient_evidence"]);

function normalizeSemanticReviewFindings(findings = [], entryId) {
  if (!Array.isArray(findings) || findings.length > 50) throw new TypeError("语义复检问题清单无效或超限");
  const seen = new Set();
  return findings.map(finding => {
    if (!finding || typeof finding.id !== "string" || !finding.id.trim() || seen.has(finding.id)
      || !SEMANTIC_REVIEW_CATEGORIES.has(finding.category) || !entryId
      || finding.targetType !== "entry" || finding.targetId !== entryId) throw new TypeError("语义复检问题身份或类别无效");
    seen.add(finding.id);
    return { findingId: finding.id, category: finding.category, message: String(finding.message || ""),
      detail: finding.detail || {} };
  });
}

function semanticReviewInstructions() {
  return [
    "如果请求包含 findings，每个 review 必须增加 findingReviews，逐一复检这些原问题；不能用 hasConflict=false 代替原问题已解决。",
    "findingReviews 每项包含 findingId、category、status、reason、evidence；status 只能是 resolved、remaining、insufficient_evidence。",
    "evidence 是 {sourceId,quote} 数组，quote 必须逐字引用该来源 text 的非空连续原文，不得改写或编造。resolved 必须至少有一项可核验证据。",
    "thin_ceo_profile 检查当前 CEO 的身份及来源可证实的教育、过往履历是否在条目中清楚表达；不得把法定代表人、董事长、创始人直接当作 CEO。",
    "不得为补齐结构编造年龄、出生年份或经历；缺少可选个人资料不是阻断发布理由。来源不能支持 CEO 身份或背景判断时返回 insufficient_evidence。",
    "stale_claim 必须对照原问题及来源中的时间、事件，判断当前条目是否已经更新或限定历史适用时间；来源没有足够时点依据不能返回 resolved。",
    "cross_page_contradiction 必须逐一核对原问题涉及的主体、字段、时间和矛盾证据；未被本次材料覆盖时返回 insufficient_evidence。",
    "reason 必须说明针对该原问题的判断依据；remaining 表示问题仍明确存在，insufficient_evidence 表示本次材料不足以判断。"
  ].join("\n");
}

function validateSemanticReviewCoverage(review, item) {
  const expected = item.findings || [];
  const received = review.findingReviews;
  if (!expected.length && received === undefined) return;
  if (!Array.isArray(received) || received.length !== expected.length) throw new Error("语义复检未覆盖全部原问题");
  const seen = new Set();
  for (const result of received) {
    const finding = expected.find(value => value.findingId === result?.findingId);
    if (!finding || seen.has(result.findingId) || result.category !== finding.category
      || !SEMANTIC_REVIEW_STATUSES.has(result.status) || typeof result.reason !== "string" || !result.reason.trim()
      || result.reason.length > 4000 || !Array.isArray(result.evidence) || result.evidence.length > 20) {
      throw new Error("语义复检身份或结果结构无效");
    }
    seen.add(result.findingId);
    if (result.status === "resolved" && !result.evidence.length) throw new Error("语义复检通过缺少来源证据");
    for (const evidence of result.evidence) {
      const source = item.sources.find(value => value.sourceId === evidence?.sourceId);
      if (!source || typeof evidence.quote !== "string" || !evidence.quote.trim() || evidence.quote.length > 8000
        || !String(source.text || "").includes(evidence.quote)) throw new Error("语义复检引用未出现在送审来源中");
    }
  }
}

function normalizeSemanticReviews(results) {
  return results.map(result => ({ findingId: result.findingId, category: result.category, status: result.status,
    reason: result.reason, evidence: result.evidence.map(({ sourceId, quote }) => ({ sourceId, quote })) }));
}
module.exports = { normalizeSemanticReviewFindings, semanticReviewInstructions, validateSemanticReviewCoverage, normalizeSemanticReviews };
