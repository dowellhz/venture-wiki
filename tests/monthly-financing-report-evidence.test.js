"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createMonthlyFinancingReportEvidenceArtifact
} = require("../financing-trends/monthly-financing-report-evidence.js");

test("monthly report evidence links structured financing claims to source urls", () => {
  const result = createMonthlyFinancingReportEvidenceArtifact({
    reportId: "monthly-1",
    title: "融资月报",
    inputRevision: "input-v1",
    collectedAt: "2026-10-05T00:00:00.000Z",
    designVersion: "design-v1",
    promptVersion: "prompt-v1",
    modelRevision: "model-v1",
    digest: {
      allEvents: [{
        id: "event-1",
        companyName: "Acme",
        financingRound: "A轮",
        amountText: "1亿元",
        evidenceLevel: "strong",
        sourceUrls: ["https://example.com/acme"]
      }]
    },
    researchResult: {
      threadId: "thread-1",
      sources: [{ url: "https://example.com/context", title: "Context" }],
      quality: { factAudit: { available: true, blockingIssues: [] } }
    }
  });

  assert.equal(result.bundle.subject.id, "monthly-1");
  assert.equal(result.bundle.sources.length, 2);
  assert.equal(result.bundle.claims[0].sourceIds.length, 1);
  assert.deepEqual(result.bundle.provenance.providers, ["open-deep-research"]);
  assert.equal(result.bundle.completeness.status, "collected");
});

test("monthly report evidence retains audit outage and blocking conflicts", () => {
  const result = createMonthlyFinancingReportEvidenceArtifact({
    reportId: "monthly-2",
    title: "融资月报",
    inputRevision: "input-v1",
    collectedAt: "2026-10-05T00:00:00.000Z",
    designVersion: "design-v1",
    promptVersion: "prompt-v1",
    modelRevision: "model-v1",
    researchResult: {
      quality: {
        factAudit: {
          available: false,
          blockingIssues: [{ id: "issue-1", field: "amount", message: "金额冲突" }]
        }
      }
    }
  });

  assert.equal(result.bundle.conflicts.length, 1);
  assert.equal(result.bundle.completeness.status, "conflicted");
  assert.equal(result.bundle.completeness.gaps.includes("事实审计暂不可用"), true);
});
