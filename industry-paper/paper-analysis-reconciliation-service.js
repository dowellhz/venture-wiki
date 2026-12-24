"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");

const TRANSIENT_PAPER_STATUSES = Object.freeze([
  "submitted",
  "fetching",
  "fetched",
  "parsing",
  "parsed",
  "analyzing"
]);

function createPaperAnalysisReconciliationService({
  reconciliationStore,
  jobStore,
  appendAuditEvent = async () => {},
  staleAfterMs = 90 * 60 * 1000,
  now = () => new Date().toISOString(),
  limit = 100
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function reconcile() {
    if (typeof reconciliationStore?.listStalePaperAnalyses !== "function"
      || typeof reconciliationStore?.markPaperAnalysisFailed !== "function") {
      return { ok: true, scanned: 0, reconciled: 0, skippedActive: 0 };
    }
    const nowIso = now();
    const cutoff = new Date(Date.parse(nowIso) - staleAfterMs).toISOString();
    const [papers, jobs] = await Promise.all([
      reconciliationStore.listStalePaperAnalyses({
        statuses: TRANSIENT_PAPER_STATUSES,
        updatedBefore: cutoff,
        limit
      }),
      readActivePaperJobs(jobStore)
    ]);
    const activePaperIds = new Set(jobs.map((job) => String(job?.payload?.paperId || "").trim()).filter(Boolean));
    let reconciled = 0;
    let skippedActive = 0;
    for (const paper of papers || []) {
      if (activePaperIds.has(paper.id)) {
        skippedActive += 1;
        continue;
      }
      const reason = "论文解读后台任务已终止或超时，原始 PDF 与解析结果已保留，可直接重试";
      const result = await reconciliationStore.markPaperAnalysisFailed({
        paperId: paper.id,
        expectedStatuses: TRANSIENT_PAPER_STATUSES,
        updatedBefore: cutoff,
        reason,
        reconciledAt: nowIso
      });
      if (!result?.updated) continue;
      reconciled += 1;
      await audit.record("industry.paper.stale_reconciled", {
        paperId: paper.id,
        previousStatus: paper.status || "",
        reason,
        reconciledAt: nowIso
      });
    }
    return {
      ok: true,
      scanned: (papers || []).length,
      reconciled,
      skippedActive
    };
  }

  return { reconcile };
}

async function readActivePaperJobs(jobStore) {
  if (typeof jobStore?.readRunnableJobs !== "function") return [];
  const jobs = await jobStore.readRunnableJobs({
    types: ["industry-paper-analysis"],
    statuses: ["queued", "running"],
    limit: 500
  });
  return Array.isArray(jobs) ? jobs : [];
}

module.exports = {
  TRANSIENT_PAPER_STATUSES,
  createPaperAnalysisReconciliationService
};
