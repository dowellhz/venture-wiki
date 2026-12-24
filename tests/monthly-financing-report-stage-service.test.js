"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("monthly financing report stage service exposes the authoritative twelve-stage pipeline", async () => {
  const { createMonthlyFinancingReportStages } = await import(
    "../financing-trends/monthly-financing-report-stage-service.mjs"
  );
  const steps = createMonthlyFinancingReportStages({
    args: {},
    appendAuditEvent: async () => {},
    id: "monthly_ai_2026-10",
    initialInput: { entries: [], sources: [], usCompanies: [] },
    inputRevision: "input-v1",
    industryResearchSnapshotService: { buildSnapshot: () => ({}) },
    modelRevision: "model-v1",
    monthlyResearchAuditService: { auditReport: async () => ({}) },
    openDeepResearchClient: { isEnabled: () => false, runResearch: async () => ({}) },
    outputDir: "/fixtures/monthly-financing-report-stage-test",
    reportPersistenceService: { preserveDraft: async () => ({}), publish: async () => ({}) },
    shouldPublish: false,
    shouldRunResearch: false,
    signal: null,
    store: { readUsCompanySourcesByCompanyIds: async () => [] },
    structuredJsonModelService: {},
    variant: "ai",
    variantConfig: { region: "all", includePublishedUsCompanyRecords: true },
    window: { fromDate: "2026-09-01", toDate: "2026-10-01" },
    durableDeliveryEnabled: "1"
  });

  assert.deepEqual(steps.map((step) => step.name), [
    "collect",
    "classify",
    "digest",
    "themes",
    "industry-snapshot",
    "company-context",
    "charts",
    "research",
    "audit",
    "evidence",
    "render",
    "persist",
    "publish"
  ]);
});
