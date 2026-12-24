"use strict";

const EXISTING_SOURCE_CATEGORIES = new Set(["citation_missing", "citation_unverified"]);
const WEB_RESEARCH_CATEGORIES = new Set(["thin_ceo_profile", "thin_company_intro", "company_field_gap", "stale_claim"]);
const HIGH_RISK_CATEGORIES = new Set(["cross_page_contradiction", "missing_source"]);
const DEFAULT_REMEDIATION_FAILURE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DEFAULT_REMEDIATION_MAX_FAILURES = 2;

function planLintRemediations(findings = [], options = {}) {
  const limit = normalizeLimit(options.limit, 5);
  const planned = (findings || [])
    .filter((finding) => finding?.status === "open")
    .flatMap((finding, index) => splitPlanByTargetField(planLintRemediation(finding, options)).map((plan, fieldIndex) => ({ finding, index, fieldIndex, plan })))
    .filter((item) => item.plan.strategy !== "none")
    .sort(compareRemediationCandidates);
  return selectBudgetedRemediationPlans(planned, limit, options).map((item) => item.plan);
}

function planLintRemediation(finding = {}, options = {}) {
  const category = String(finding.category || "").trim();
  if (category === "fact_audit_status") return emptyPlan(finding, "audit-status-only");
  if (!category || finding.status !== "open") return emptyPlan(finding, "not-open");
  if (options.ignoreRetryPolicy !== true && hasReachedRemediationFailureLimit(finding, options)) {
    return buildPlan(finding, {
      strategy: "manual_review",
      autoApplyPolicy: "never",
      riskLevel: "medium",
      reason: "remediation-max-failures"
    });
  }
  if (options.ignoreRetryPolicy !== true && isInRemediationCooldown(finding, options)) return emptyPlan(finding, "remediation-cooldown");
  if (HIGH_RISK_CATEGORIES.has(category)) {
    return buildPlan(finding, {
      strategy: "manual_review",
      autoApplyPolicy: "never",
      riskLevel: "high",
      reason: "high-risk-semantic-or-source-gap"
    });
  }
  if (EXISTING_SOURCE_CATEGORIES.has(category)) {
    return buildPlan(finding, {
      strategy: "existing_sources",
      autoApplyPolicy: "deterministic_only",
      riskLevel: "low",
      targetFields: inferTargetFields(finding),
      reason: "repair-from-linked-sources"
    });
  }
  if (WEB_RESEARCH_CATEGORIES.has(category)) {
    return buildPlan(finding, {
      strategy: "web_research",
      autoApplyPolicy: "quality_gate",
      riskLevel: "medium",
      targetFields: inferTargetFields(finding),
      queries: buildResearchQueries(finding),
      reason: "needs-external-evidence"
    });
  }
  return buildPlan(finding, {
    strategy: "manual_review",
    autoApplyPolicy: "never",
    riskLevel: "medium",
    reason: "unsupported-category"
  });
}

function buildPlan(finding, plan) {
  return {
    findingId: String(finding.id || "").trim(),
    targetType: String(finding.targetType || "").trim(),
    targetId: String(finding.targetId || "").trim(),
    category: String(finding.category || "").trim(),
    title: String(finding.title || "").trim(),
    strategy: plan.strategy,
    autoApplyPolicy: plan.autoApplyPolicy,
    riskLevel: plan.riskLevel,
    targetField: String(plan.targetField || "").trim(),
    targetFields: Array.isArray(plan.targetFields) ? plan.targetFields : [],
    queries: Array.isArray(plan.queries) ? plan.queries : [],
    reason: plan.reason || ""
  };
}

function splitPlanByTargetField(plan = {}) {
  if (!Array.isArray(plan.targetFields) || plan.targetFields.length <= 1) {
    const targetField = plan.targetField || plan.targetFields?.[0] || "";
    return [{
      ...plan,
      targetField,
      targetFields: targetField ? [targetField] : [],
      queries: targetField ? filterQueriesForTargetField(plan.queries || [], targetField, plan) : plan.queries
    }];
  }
  return plan.targetFields.map((field) => ({
    ...plan,
    targetField: field,
    targetFields: [field],
    queries: filterQueriesForTargetField(plan.queries || [], field, plan)
  }));
}

function filterQueriesForTargetField(queries = [], field = "", plan = {}) {
  const title = String(plan.title || "").trim();
  const queryValues = (queries || []).map((query) => String(query?.query || query || "").trim()).filter(Boolean);
  if (field === "sections.CEO") {
    return (plan.category === "thin_ceo_profile"
      ? [`${title} CEO 首席执行官 Chief Executive Officer`, `${title} CEO 教育背景 过往履历 官网 管理团队`]
      : [`${title} CEO 首席执行官 Chief Executive Officer`]).filter(Boolean);
  }
  if (field === "sections.创始团队") {
    const selected = queryValues.filter((query) => /创始|团队|负责人|管理团队|高管|履历/i.test(query));
    return selected.length ? selected : [`${title} 创始团队 创始人 联合创始人 核心团队`].filter(Boolean);
  }
  if (field === "sections.成立时间") {
    return [
      `${title} 成立时间 工商信息 公司简介`,
      `${title} 成立于 创立于 官网`
    ].filter(Boolean);
  }
  if (field === "sections.总部/所在地") {
    return [
      `${title} 总部 地址 所在地 公司简介`,
      `${title} 官网 地址`
    ].filter(Boolean);
  }
  if (field === "sections.官网") {
    return [
      `${title} 官网 官方网站`,
      `${title} official website`
    ].filter(Boolean);
  }
  if (!queryValues.length) return [];
  if (field === "sections.经营进展") {
    const selected = queryValues.filter((query) => /经营|进展|客户|融资|产品|研发|交付|部署/i.test(query));
    return selected.length ? selected : [`${title} 最新 经营进展 融资 客户`].filter(Boolean);
  }
  if (field === "sections.本轮融资" || field === "sections.融资历史") {
    const selected = queryValues.filter((query) => /融资|投资|金额|轮次/i.test(query));
    return selected.length ? selected : [`${title} 融资 金额 轮次 投资方`].filter(Boolean);
  }
  return queryValues;
}

function emptyPlan(finding, reason) {
  return buildPlan(finding, {
    strategy: "none",
    autoApplyPolicy: "never",
    riskLevel: "none",
    reason
  });
}

function inferTargetFields(finding = {}) {
  const category = String(finding.category || "");
  if (category === "thin_ceo_profile") return ["sections.CEO"];
  if (category === "thin_company_intro") return ["summary", "sections.公司简介", "sections.核心业务", "sections.商业模式", "sections.产品与服务", "sections.经营进展"];
  if (category === "company_field_gap") {
    const fields = Array.isArray(finding.detail?.missingFields) ? finding.detail.missingFields : [];
    return Array.from(new Set(fields.flatMap(expandMissingField).map((field) => `sections.${field}`))).slice(0, 8);
  }
  if (category === "stale_claim") return ["summary", "sections.经营进展"];
  if (category === "citation_missing" || category === "citation_unverified") return ["citations"];
  return [];
}

function expandMissingField(field) {
  const value = String(field || "").trim();
  if (value === "CEO/创始团队") return ["创始团队", "CEO"];
  if (value === "客户/案例") return ["客户/案例", "经营进展"];
  return value ? [value] : [];
}

function buildResearchQueries(finding = {}) {
  const title = String(finding.title || "").trim();
  if (!title) return [];
  if (finding.category === "thin_ceo_profile") {
    return [
      `${title} CEO 创始人 董事长 法定代表人`,
      `${title} 创始团队 高管 管理团队 履历`,
      `${title} 官网 创始人 团队 负责人`
    ];
  }
  if (finding.category === "thin_company_intro") return [`${title} 公司 产品 商业模式 融资`, `${title} 官网 业务 经营进展 客户`];
  if (finding.category === "company_field_gap") return [`${title} 公司 官网 产品 融资`, `${title} 商业模式 经营进展`];
  if (finding.category === "stale_claim") return [`${title} 最新 经营进展 融资 客户`];
  return [];
}

function normalizeLimit(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(50, Math.floor(parsed));
}

function selectFairRemediationPlans(items = [], limit = 5) {
  const groups = new Map();
  for (const item of items || []) {
    const key = item.plan.targetId || item.plan.findingId || `finding:${item.index}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const selected = [];
  const queues = Array.from(groups.values()).filter((queue) => queue.length);
  while (selected.length < limit && queues.length) {
    let progressed = false;
    for (const queue of queues) {
      if (!queue.length || selected.length >= limit) continue;
      selected.push(queue.shift());
      progressed = true;
    }
    for (let index = queues.length - 1; index >= 0; index -= 1) {
      if (!queues[index].length) queues.splice(index, 1);
    }
    if (!progressed) break;
  }
  return selected;
}

function selectBudgetedRemediationPlans(items = [], limit = 5, options = {}) {
  const manualLimit = normalizeManualReviewLimit(options.manualReviewLimit, Math.min(1, limit));
  const manual = items.filter((item) => item.plan.strategy === "manual_review");
  const actionable = items.filter((item) => item.plan.strategy !== "manual_review");
  const selectedManual = selectFairRemediationPlans(manual, manualLimit);
  const selectedActionable = selectFairRemediationPlans(actionable, Math.max(0, limit - selectedManual.length));
  const selectedIds = new Set([...selectedManual, ...selectedActionable].map((item) => item.plan.findingId));
  if (selectedManual.length + selectedActionable.length >= limit) return [...selectedManual, ...selectedActionable];
  const backfill = selectFairRemediationPlans(items.filter((item) => !selectedIds.has(item.plan.findingId)), limit - selectedManual.length - selectedActionable.length);
  return [...selectedManual, ...selectedActionable, ...backfill];
}

function normalizeManualReviewLimit(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(50, Math.floor(parsed));
}

function compareRemediationCandidates(a = {}, b = {}) {
  return compareNumbers(severityRank(a.finding), severityRank(b.finding))
    || compareNumbers(strategyRank(a.plan), strategyRank(b.plan))
    || compareNumbers(lastAttemptedRank(a.finding), lastAttemptedRank(b.finding))
    || compareNumbers(targetFieldRank(a.plan), targetFieldRank(b.plan))
    || compareNumbers(a.index, b.index)
    || compareNumbers(a.fieldIndex, b.fieldIndex);
}

function strategyRank(plan = {}) {
  const strategy = String(plan.strategy || "");
  if (strategy === "web_research") return 0;
  if (strategy === "existing_sources") return 1;
  if (strategy === "manual_review") return 2;
  return 3;
}

function targetFieldRank(plan = {}) {
  const field = String(plan.targetField || (plan.targetFields || [])[0] || "");
  if (field === "sections.官网") return 0;
  if (field === "sections.总部/所在地") return 1;
  if (field === "sections.公司定位") return 2;
  if (field === "sections.产品与服务") return 3;
  if (field === "sections.核心业务") return 4;
  if (field === "sections.经营进展") return 5;
  if (field === "sections.创始团队") return 6;
  if (field === "sections.成立时间") return 20;
  if (field === "sections.CEO") return 30;
  return 10;
}

function severityRank(finding = {}) {
  const severity = String(finding.severity || "");
  if (severity === "error") return 0;
  if (severity === "warn") return 1;
  if (severity === "info") return 2;
  return 3;
}

function lastAttemptedRank(finding = {}) {
  const timestamps = [
    finding.detail?.remediation?.updatedAt,
    finding.detail?.lastFailedAt
  ].map((value) => Date.parse(String(value || ""))).filter(Number.isFinite);
  if (!timestamps.length) return 0;
  return Math.max(...timestamps);
}

function compareNumbers(left, right) {
  return Number(left || 0) - Number(right || 0);
}

function hasReachedRemediationFailureLimit(finding = {}, options = {}) {
  const maxFailures = normalizeLimit(options.maxFailureCount, DEFAULT_REMEDIATION_MAX_FAILURES);
  return readRemediationFailureCount(finding) >= maxFailures;
}

function isInRemediationCooldown(finding = {}, options = {}) {
  const lastFailedAt = Date.parse(String(finding.detail?.lastFailedAt || ""));
  if (!Number.isFinite(lastFailedAt)) return false;
  const nowTime = Date.parse(String(typeof options.now === "function" ? options.now() : options.now || ""));
  if (!Number.isFinite(nowTime)) return false;
  const cooldownMs = normalizePositiveNumber(options.failureCooldownMs, DEFAULT_REMEDIATION_FAILURE_COOLDOWN_MS);
  return nowTime - lastFailedAt >= 0 && nowTime - lastFailedAt < cooldownMs;
}

function readRemediationFailureCount(finding = {}) {
  const value = Number(finding.detail?.remediationFailureCount || 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function normalizePositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = {
  planLintRemediation,
  planLintRemediations,
  splitPlanByTargetField,
  filterQueriesForTargetField,
  buildResearchQueries,
  inferTargetFields,
  expandMissingField,
  hasReachedRemediationFailureLimit,
  isInRemediationCooldown,
  readRemediationFailureCount,
  selectFairRemediationPlans,
  selectBudgetedRemediationPlans,
  DEFAULT_REMEDIATION_FAILURE_COOLDOWN_MS,
  DEFAULT_REMEDIATION_MAX_FAILURES
};
