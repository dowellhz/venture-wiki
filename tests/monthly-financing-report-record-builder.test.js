"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildMonthlyFinancingDeliveryKinds,
  buildMonthlyFinancingReportDraft,
  buildMonthlyFinancingReportEntry
} = require("../financing-trends/monthly-financing-report-record-builder.js");

const input = {
  id: "ai_financing_monthly_trend_2026-07-02_2026-08-01",
  title: "AI 行业投融资月度趋势观察",
  linkedReport: "# 摘要\n有正文。",
  summary: "摘要",
  digest: {
    id: "digest_1",
    from: "2026-07-02",
    to: "2026-08-01",
    region: "ALL",
    eventCount: 20,
    financingGrowth: {
      schemaVersion: 1,
      period: "monthly",
      charts: [{ id: "monthly-event-count-growth", categories: ["26-06", "26-07"] }]
    },
    reportCharts: {
      schemaVersion: 1,
      charts: [{ id: "industry-event-count", categories: ["Agent", "基础设施"] }]
    },
    generatedAt: "2026-08-04T00:00:00.000Z"
  },
  research: {
    error: "融资月报事实审计不可用",
    quality: { factAudit: { available: false }, warnings: ["审计返回非法 JSON"] }
  },
  variant: "ai",
  variantConfig: {
    tags: ["投融资速递"],
    researchTemplate: "ai_financing_monthly_trend"
  },
  outputPath: "data/financing-trends/ai",
  evidenceBundle: { schemaVersion: 1, bundleId: "evidence-1" },
  evidenceArtifactRef: { artifactId: "evidence-1", contentHash: "sha256:abc" },
  now: "2026-08-04T01:00:00.000Z"
};

test("monthly report builder preserves an audit-blocked report as a visible retryable draft", () => {
  const draft = buildMonthlyFinancingReportDraft(input);

  assert.equal(draft.id, `draft_${input.id}`);
  assert.equal(draft.status, "草稿");
  assert.equal(draft.companyIntro, input.linkedReport);
  assert.equal(draft.data.finalEntryCandidateId, input.id);
  assert.equal(draft.researchPlan.autoPublishEligible, false);
  assert.equal(draft.researchPlan.reaudit.retryable, true);
  assert.deepEqual(draft.researchPlan.blockingReasons, ["融资月报事实审计不可用"]);
  assert.equal(draft.researchPlan.evidenceBundle.bundleId, "evidence-1");
  assert.equal(draft.researchPlan.evidenceArtifactRef.artifactId, "evidence-1");
});

test("monthly report builder creates a published record from the same durable content", () => {
  const entry = buildMonthlyFinancingReportEntry(input);

  assert.equal(entry.id, input.id);
  assert.equal(entry.status, "已发布");
  assert.equal(entry.companyIntro, input.linkedReport);
  assert.equal(entry.financingTrend.outputDir, input.outputPath);
  assert.deepEqual(entry.financingTrend.deliveryKinds, []);
  assert.deepEqual(entry.financingGrowth, input.digest.financingGrowth);
  assert.deepEqual(entry.reportCharts, input.digest.reportCharts);
});

test("monthly report builder records explicit durable delivery routing", () => {
  const entry = buildMonthlyFinancingReportEntry({
    ...input,
    variantConfig: { ...input.variantConfig, deliveryKinds: ["monthly-financing-email"] }
  });

  assert.deepEqual(entry.financingTrend.deliveryKinds, ["monthly-financing-email"]);
});

test("monthly report delivery routing remains opt-in", () => {
  assert.deepEqual(buildMonthlyFinancingDeliveryKinds(), []);
  assert.deepEqual(buildMonthlyFinancingDeliveryKinds("1"), [
    "monthly-financing-email"
  ]);
});
