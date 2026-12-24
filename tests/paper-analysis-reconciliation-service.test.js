"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TRANSIENT_PAPER_STATUSES,
  createPaperAnalysisReconciliationService
} = require("../industry-paper/paper-analysis-reconciliation-service.js");

test("paper reconciliation preserves completed drafts for manual exception handling", () => {
  assert.equal(TRANSIENT_PAPER_STATUSES.includes("draft"), false);
});

test("paper reconciliation fails only stale analyses without active jobs", async () => {
  const updates = [];
  const audits = [];
  const service = createPaperAnalysisReconciliationService({
    reconciliationStore: {
      listStalePaperAnalyses: async () => [
        { id: "paper_stale", status: "analyzing" },
        { id: "paper_active", status: "analyzing" }
      ],
      markPaperAnalysisFailed: async (payload) => {
        updates.push(payload);
        return { ok: true, updated: true };
      }
    },
    jobStore: {
      readRunnableJobs: async () => [{
        type: "industry-paper-analysis",
        status: "running",
        payload: { paperId: "paper_active" }
      }]
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    staleAfterMs: 60_000,
    now: () => "2026-07-24T12:00:00.000Z"
  });

  const result = await service.reconcile();

  assert.equal(result.scanned, 2);
  assert.equal(result.reconciled, 1);
  assert.equal(result.skippedActive, 1);
  assert.equal(updates[0].paperId, "paper_stale");
  assert.match(updates[0].reason, /PDF 与解析结果已保留/);
  assert.equal(audits[0].type, "industry.paper.stale_reconciled");
});

test("paper reconciliation treats a concurrent paper update as a safe no-op", async () => {
  const service = createPaperAnalysisReconciliationService({
    reconciliationStore: {
      listStalePaperAnalyses: async () => [{ id: "paper_retrying", status: "analyzing" }],
      markPaperAnalysisFailed: async () => ({ ok: true, updated: false })
    },
    jobStore: { readRunnableJobs: async () => [] },
    now: () => "2026-07-24T12:00:00.000Z"
  });

  const result = await service.reconcile();

  assert.equal(result.reconciled, 0);
});
