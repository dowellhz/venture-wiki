"use strict";
const { Result } = require("../shared/result.js");
const { ThinCompanyIntroRule } = require("./lint-rules/thin-company-intro-rule.js");
const { stripCitations } = require("./wiki-lint-source-quality-service.js");
const { detectCompanyFieldGaps } = require("./wiki-lint-entry-signals.js");
const { computeCitationFindings } = require("./wiki-lint-scan-service.js");

// These checks resolve only the original structural/citation finding. They are
// not factual approval of the generated company profile or its other findings.
function inspectRemediationFinding({ entry, finding, sources = [] }, { citationEvidenceService, now } = {}) {
  const category = finding?.category;
  if (finding?.detail?.auditProjection || ["cross_page_contradiction", "stale_claim", "thin_ceo_profile"].includes(category)) {
    return Result.ok({ status: "pending", category, reason: "fact-review-required" });
  }
  if (entry?.id !== finding?.targetId || finding?.targetType !== "entry" || entry?.type !== "公司") {
    return Result.fail("复检目标不匹配", { code: "REMEDIATION_RECHECK_INPUT_CONFLICT" });
  }
  let remaining;
  if (category === "thin_company_intro") {
    remaining = new ThinCompanyIntroRule().check({ entry, context: { stripCitations } });
  } else if (category === "company_field_gap") {
    remaining = detectCompanyFieldGaps(entry).map(field => ({ field }));
  } else if (["citation_missing", "citation_unverified"].includes(category)) {
    if (typeof citationEvidenceService?.verifyEntryCitations !== "function") {
      return Result.ok({ status: "pending", category, reason: "citation-verifier-unavailable" });
    }
    const ids = new Set(entry.sourceIds || []);
    if (!ids.size || sources.length !== ids.size || new Set(sources.map(source => source.id)).size !== ids.size
      || sources.some(source => !ids.has(source.id))) return Result.fail("引用复检缺少完整来源", { code: "REMEDIATION_RECHECK_INPUT_CONFLICT" });
    const body = [entry.summary, entry.companyIntro, ...Object.values(entry.sections || {})].filter(Boolean).join("\n");
    if (stripCitations(body).length < 40) return Result.ok({ status: "pending", category, reason: "insufficient-body" });
    // Both citation categories are one scope: removing citations cannot make an
    // unverified-citation finding appear fixed by changing its category.
    remaining = computeCitationFindings(entry, sources, { citationEvidenceService, id: () => "recheck", now });
  } else return Result.ok({ status: "pending", category, reason: "unsupported-recheck-category" });
  return Result.ok({ status: remaining.length ? "remaining" : "resolved", category, remaining });
}

function projectRemediationRecheck(projected, sources, { inspectFinding = inspectRemediationFinding, now } = {}) {
  if (projected.execution.stage !== "applied" || projected.execution.status !== "succeeded") return projected;
  let result;
  try {
    // A checker must not mutate the body that is about to be durably retained.
    result = inspectFinding(structuredClone({ entry: projected.entry, finding: projected.finding, sources }), { now });
    if (result?.ok !== true || result.category !== projected.finding.category || !["resolved", "remaining", "pending"].includes(result.status)
      || (result.status !== "pending" && (!Array.isArray(result.remaining) || (result.status === "resolved") !== (result.remaining.length === 0)))) {
      result = Result.ok({ status: "pending", reason: result?.error || "recheck-not-confirmed" });
    }
  } catch (error) {
    result = Result.ok({ status: "pending", reason: error?.message || "recheck-unavailable" });
  }
  const at = now();
  const finding = projected.finding;
  const pending = result.status === "pending";
  finding.status = result.status === "resolved" ? "resolved" : "open";
  finding.resolvedAt = result.status === "resolved" ? at : "";
  finding.detail.remediationApplied.requiresReaudit = pending;
  finding.detail.remediationRecheck = { version: 1, scope: "structural-and-citation", status: result.status, checkedAt: at,
    executionId: projected.execution.id, reason: String(result.reason || "").slice(0, 1000), remaining: (result.remaining || []).slice(0, 50).map(item => ({
      category: String(item?.category || finding.category), field: String(item?.field || ""), message: String(item?.message || "").slice(0, 2000)
    })) };
  projected.outcome = { ...projected.outcome, requiresReaudit: pending, findingResolved: result.status === "resolved", recheckStatus: result.status };
  return projected;
}
module.exports = { inspectRemediationFinding, projectRemediationRecheck };
