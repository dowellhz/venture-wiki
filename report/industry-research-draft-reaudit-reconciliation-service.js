"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createIndustryResearchDraftReauditReconciliationService({
  readCandidates,
  enqueueDraft,
  appendAuditEvent = async () => {},
  batchSize = 10
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function reconcile({ actor = "行业研究草稿自动复审巡检" } = {}) {
    if (typeof readCandidates !== "function") {
      return Result.fail("行业研究草稿复审候选读取服务不可用");
    }
    if (typeof enqueueDraft !== "function") {
      return Result.fail("行业研究草稿复审入队服务不可用");
    }
    try {
      const limit = Math.max(1, Number(batchSize) || 10);
      const scanLimit = Math.min(100, limit * 10);
      const candidates = await readCandidates(scanLimit);
      const stats = {
        candidates: Array.isArray(candidates) ? candidates.length : 0,
        scanned: 0,
        queued: 0,
        alreadyQueued: 0,
        skipped: 0,
        failed: 0
      };
      for (const draft of Array.isArray(candidates) ? candidates : []) {
        if (stats.queued >= limit) break;
        stats.scanned += 1;
        const result = await enqueueDraft({ draft, actor });
        if (result?.ok === false) {
          stats.failed += 1;
        } else if (result?.duplicate) {
          stats.alreadyQueued += 1;
        } else if (result?.status === "skipped") {
          stats.skipped += 1;
        } else {
          stats.queued += 1;
        }
      }
      if (stats.candidates || stats.failed) {
        await audit.record("industry.research.draft_reaudit.reconciled", {
          actor,
          ...stats
        }).catch(() => {});
      }
      return Result.ok(stats);
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { reconcile };
}

module.exports = {
  createIndustryResearchDraftReauditReconciliationService
};
