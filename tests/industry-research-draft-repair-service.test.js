"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createIndustryResearchDraftRepairService,
  hasRetryableIndustryResearchRepairFailure,
  isRetryableIndustryResearchRepairError
} = require("../report/industry-research-draft-repair-service.js");

test("industry draft repair reuses the persisted report and returns newly audited evidence", async () => {
  const calls = [];
  const service = createIndustryResearchDraftRepairService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (input) => {
        calls.push(input);
        return {
          report: "# 摘要\n\n修复后的完整报告。",
          threadId: "thread_repair",
          sources: [{ url: "https://example.com/filing" }]
        };
      }
    },
    researchSourceService: {
      hydrateResearchSources: async (_sources, options) => {
        assert.equal(options.report, "# 摘要\n\n修复后的完整报告。");
        assert.equal(options.researchTemplate, "industry_overview");
        return Result.ok({
          pages: [{ url: "https://example.com/filing" }],
          factFindings: [],
          reportIntegrity: { available: true, complete: true, blocking: false, findings: [] }
        });
      }
    }
  });

  const result = await service.repairDraft({
    draft: {
      title: "算力行业",
      researchTemplate: "industry_overview",
      researchPlan: { planning: { queryGroups: [] } }
    },
    report: "# 摘要\n\n原报告。",
    review: {
      pages: [{ url: "https://example.com/old" }],
      factFindings: [{
        code: "unsupported_hard_fact",
        severity: "high",
        section: "财务表现",
        quote: "营收达到 19.2 亿美元",
        reason: "缺少公司披露或监管文件支持",
        resolved: false
      }]
    },
    decision: { blockingReasons: ["关键财务事实缺少一手来源"] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.report, "# 摘要\n\n修复后的完整报告。");
  assert.equal(result.repair.threadId, "thread_repair");
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /关键财务事实缺少一手来源/);
  assert.match(calls[0].prompt, /原报告/);
  assert.match(calls[0].prompt, /原文：营收达到 19\.2 亿美元/);
  assert.match(calls[0].prompt, /仅增加「待核验」「约」「据报道」「可能」等限定词不算完成/);
  assert.match(calls[0].prompt, /无法核验时，必须从摘要、正文、表格、结论和参考来源说明中删除/);
});

test("industry draft repair recognizes only transient failed repair records as retryable", () => {
  const transient = {
    researchPlan: { repair: { attempted: true, ok: false, error: "Open Deep Research 调用失败：fetch failed" } }
  };
  const factual = {
    researchPlan: { repair: { attempted: true, ok: false, error: "关键来源不能支持正文结论" } }
  };

  assert.equal(hasRetryableIndustryResearchRepairFailure(transient), true);
  assert.equal(hasRetryableIndustryResearchRepairFailure(factual), false);
  assert.equal(isRetryableIndustryResearchRepairError("request timed out"), true);
  assert.equal(isRetryableIndustryResearchRepairError("报告缺少关键来源"), false);
  assert.equal(hasRetryableIndustryResearchRepairFailure({
    researchPlan: {
      repair: {
        attempted: true,
        ok: false,
        retryable: false,
        error: "Open Deep Research 调用失败：fetch failed"
      }
    }
  }), false);
});

test("industry draft repair resumes interrupted generation instead of revising placeholder text", async () => {
  let receivedResume = null;
  const service = createIndustryResearchDraftRepairService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ resume }) => {
        receivedResume = resume;
        return {
          report: "# 摘要\n\n恢复原研究任务得到的完整报告。",
          threadId: resume.threadId,
          runId: resume.runId,
          sources: []
        };
      }
    }
  });

  const result = await service.repairDraft({
    draft: {
      title: "Agent OS",
      researchTemplate: "technical",
      researchPlan: {
        generation: { status: "interrupted" },
        planning: { status: "fallback", sections: [], questions: [], queryGroups: [] },
        openDeepResearch: { threadId: "thread_original", runId: "run_original" }
      }
    },
    report: "研究生成暂时中断。",
    review: { pages: [] },
    decision: { blockingReasons: ["生成中断"] }
  });

  assert.equal(result.ok, true);
  assert.equal(receivedResume.runId, "run_original");
  assert.match(result.report, /完整报告/);
});

test("industry draft repair detects unresolved high-risk findings for bounded follow-up repair", () => {
  const { hasRepairableIndustryResearchFactFindings } = require("../report/industry-research-draft-repair-service.js");

  assert.equal(hasRepairableIndustryResearchFactFindings({
    researchPlan: {
      factFindings: [{ severity: "high", resolved: false }]
    }
  }), true);
  assert.equal(hasRepairableIndustryResearchFactFindings([
    { severity: "medium", resolved: false },
    { severity: "high", resolved: true }
  ]), false);
});
