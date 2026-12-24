const test = require("node:test");
const assert = require("node:assert/strict");
const {
  planLintRemediation,
  planLintRemediations,
  isInRemediationCooldown,
  hasReachedRemediationFailureLimit
} = require("../quality/wiki-lint-remediation-planner.js");
const { createEmptyRemediationSummary, createRemediationExecution, summarizeRemediationExecutions } = require("../quality/wiki-lint-remediation-result.js");
test("lint remediation planner limits manual review plans so actionable repairs are not starved", () => {
  const plans = planLintRemediations([
    { id: "f1", status: "open", severity: "error", category: "missing_source", targetId: "entry1", title: "缺来源一" },
    { id: "f2", status: "open", severity: "error", category: "missing_source", targetId: "entry2", title: "缺来源二" },
    { id: "f3", status: "open", severity: "warn", category: "company_field_gap", targetId: "entry3", title: "可修公司一", detail: { missingFields: ["官网"] } },
    { id: "f4", status: "open", severity: "warn", category: "thin_ceo_profile", targetId: "entry4", title: "可修公司二" }
  ], { limit: 3 });

  assert.deepEqual(plans.map((plan) => [plan.findingId, plan.strategy]), [
    ["f1", "manual_review"],
    ["f3", "web_research"],
    ["f4", "web_research"]
  ]);
});

test("lint remediation planner skips recent failures and plans later findings", () => {
  const plans = planLintRemediations([
    {
      id: "f1",
      status: "open",
      category: "company_field_gap",
      targetId: "e1",
      title: "冷却公司",
      detail: { lastFailedAt: "2026-07-05T12:00:00.000Z", remediationFailureCount: 1 }
    },
    {
      id: "f2",
      status: "open",
      category: "company_field_gap",
      targetId: "e2",
      title: "后续公司",
      detail: { missingFields: ["经营进展"] }
    }
  ], {
    limit: 1,
    now: "2026-07-05T13:00:00.000Z"
  });

  assert.equal(isInRemediationCooldown({
    detail: { lastFailedAt: "2026-07-05T12:00:00.000Z" }
  }, { now: "2026-07-05T13:00:00.000Z" }), true);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].findingId, "f2");
});

test("lint remediation planner escalates repeated failures to manual review", () => {
  const finding = {
    id: "f1",
    status: "open",
    category: "company_field_gap",
    targetId: "e1",
    title: "失败公司",
    detail: { remediationFailureCount: 2, lastFailedAt: "2026-07-05T12:00:00.000Z" }
  };
  const plan = planLintRemediation(finding, { now: "2026-07-05T13:00:00.000Z" });

  assert.equal(hasReachedRemediationFailureLimit(finding), true);
  assert.equal(plan.strategy, "manual_review");
  assert.equal(plan.reason, "remediation-max-failures");
});

test("lint remediation planner can bypass retry policy for manual prepare", () => {
  const plan = planLintRemediation({
    id: "f1",
    status: "open",
    category: "company_field_gap",
    targetId: "e1",
    title: "手动公司",
    detail: {
      missingFields: ["经营进展"],
      remediationFailureCount: 2,
      lastFailedAt: "2026-07-05T12:00:00.000Z"
    }
  }, {
    ignoreRetryPolicy: true,
    now: "2026-07-05T13:00:00.000Z"
  });

  assert.equal(plan.strategy, "web_research");
  assert.equal(plan.reason, "needs-external-evidence");
});

test("lint remediation summary reports pipeline counters", () => {
  assert.deepEqual(createEmptyRemediationSummary(), {
    planned: 0,
    researchSucceeded: 0,
    patchGenerated: 0,
    qualityPassed: 0,
    autoApplied: 0,
    queuedReview: 0,
    rejected: 0,
    failed: 0
  });
  assert.deepEqual(summarizeRemediationExecutions([
    { stage: "planned", status: "succeeded" },
    { stage: "researched", status: "succeeded" },
    { stage: "generated", status: "succeeded" },
    { stage: "gated", status: "succeeded", quality: { decision: "auto_apply" } },
    { stage: "applied", status: "succeeded" },
    { stage: "queued", status: "succeeded", quality: { decision: "review_required" } },
    { stage: "rejected", status: "succeeded", quality: { decision: "reject" } },
    { stage: "researched", status: "failed" }
  ]), {
    planned: 1,
    researchSucceeded: 1,
    patchGenerated: 1,
    qualityPassed: 1,
    autoApplied: 1,
    queuedReview: 1,
    rejected: 1,
    failed: 1
  });
});

test("lint remediation summary counts review queue once per queued execution", () => {
  const summary = summarizeRemediationExecutions([
    { stage: "generated", status: "succeeded", quality: { decision: "review_required" } },
    { stage: "gated", status: "succeeded", quality: { decision: "review_required" } },
    { stage: "queued", status: "succeeded", quality: { decision: "review_required" } }
  ]);

  assert.equal(summary.queuedReview, 1);
});

test("lint remediation execution stores research and patch artifacts", () => {
  assert.deepEqual(createRemediationExecution({
    id: "exec1",
    findingId: "finding1",
    targetId: "entry1",
    category: "thin_ceo_profile",
    stage: "researched",
    strategy: "web_research",
    researchBundle: { sources: [{ url: "https://example.com", quote: "CEO 张三" }] }
  }), {
    id: "exec1",
    mode: "auto_remediation",
    findingId: "finding1",
    targetId: "entry1",
    targetField: "",
    category: "thin_ceo_profile",
    stage: "researched",
    status: "succeeded",
    strategy: "web_research",
    originalValue: "",
    generatedCandidate: null,
    researchBundle: { sources: [{ url: "https://example.com", quote: "CEO 张三" }] },
    patch: null,
    applyResult: null,
    effects: [],
    quality: null,
    error: "",
    startedAt: "",
    finishedAt: ""
  });
});
