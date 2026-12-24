"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIndustryResearchDraftReauditReconciliationRuntime
} = require("../report/industry-research-draft-reaudit-runtime.js");

test("industry draft reaudit reconciliation queues only transient audit blockers", async () => {
  const jobs = [];
  const limits = [];
  const runtime = createIndustryResearchDraftReauditReconciliationRuntime({
    postgresWikiStore: {
      readIndustryResearchDraftReauditCandidates: async (limit) => {
        limits.push(limit);
        return [
        draft("draft_retry", ["模型未返回可执行的报告完整性判断"]),
        {
          ...draft("draft_repair", ["关键规模仅依赖二手来源"]),
          researchPlan: {
            ...draft("draft_repair", []).researchPlan,
            autoPublishEligible: false,
            blockingReasons: ["关键规模仅依赖二手来源"],
            repair: {
              attempted: true,
              ok: false,
              error: "Open Deep Research 调用失败：fetch failed"
            }
          }
        },
        draft("draft_manual", ["来源无法支持关键市场规模"])
        ];
      }
    },
    enqueuePersistedJob: async (jobId, metadata) => {
      jobs.push({ jobId, metadata });
      return { ok: true, status: "queued" };
    },
    intervalMs: 60_000,
    batchSize: 10,
    maxAttempts: 2
  });

  const result = await runtime.scheduler.runIfDue();

  assert.equal(result.ok, true);
  assert.equal(result.queued, 2);
  assert.equal(result.skipped, 1);
  assert.deepEqual(limits, [100]);
  assert.equal(jobs[0].metadata.type, "industry-research-draft-reaudit");
  assert.equal(jobs[0].metadata.retryFailed, true);
  assert.equal(jobs[0].metadata.maxFailedRetries, 2);
  assert.equal(jobs[0].metadata.payload.draftId, "draft_retry");
  assert.equal(jobs[0].metadata.payload.attempt, 1);
  assert.equal(jobs[1].metadata.payload.draftId, "draft_repair");
});

function draft(id, blockingReasons) {
  return {
    id,
    title: id,
    type: "行业",
    researchTemplate: "industry_overview",
    researchPlan: {
      autoPublishEligible: false,
      blockingReasons
    }
  };
}
