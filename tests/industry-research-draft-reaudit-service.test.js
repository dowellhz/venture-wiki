"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { Result } = require("../shared/result.js");
const { createEntryPublishPort } = require("../entry/entry-publish-port.js");
const {
  createIndustryResearchDraftReauditService,
  isIndustryResearchDraftReauditCandidate
} = require("../report/industry-research-draft-reaudit-service.js");

test("industry draft reaudit reuses the report, persists evidence and publishes through the workflow", async () => {
  const state = createState();
  const approvals = [];
  const service = createIndustryResearchDraftReauditService({
    store: createStore(state),
    researchSourceService: {
      hydrateResearchSources: async (urls, options) => {
        assert.deepEqual(urls, ["https://example.com/report"]);
        assert.equal(options.report, state.draft.companyIntro);
        return Result.ok(successfulReview());
      }
    },
    publishPort: createEntryPublishPort({
      approveDraft: async (payload) => {
        approvals.push(payload);
        assert.equal(state.source.publicPages.length, 1);
        state.draft = null;
        return Result.ok({ entryId: "entry_industry" });
      }
    }),
    now: () => "2026-07-30T08:00:00.000Z"
  });

  const result = await service.runJob({
    job: {
      id: "job_reaudit_1",
      payload: {
        draftId: "draft_industry",
        attempt: 1,
        actor: "自动复审"
      }
    },
    context: { reportProgress: () => {} }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_industry");
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].bypassQualityGate, false);
  assert.equal(approvals[0].qualityProfile, "industry_publish");
  assert.equal(approvals[0].versionSource, "industry_research_draft_reaudit");
});

test("industry draft reaudit preserves grounded high-risk blockers without retrying", async () => {
  const state = createState();
  let approvals = 0;
  const service = createIndustryResearchDraftReauditService({
    store: createStore(state),
    researchSourceService: {
      hydrateResearchSources: async () => Result.ok({
        ...successfulReview(),
        factFindings: [{
          code: "unsupported_hard_fact",
          severity: "high",
          quote: "行业规模正文。",
          reason: "来源无法支持该市场规模",
          resolved: false
        }]
      })
    },
    publishPort: createEntryPublishPort({
      approveDraft: async () => {
        approvals += 1;
        return Result.ok({ entryId: "should_not_publish" });
      }
    })
  });

  const result = await service.runJob({
    job: { payload: { draftId: "draft_industry", attempt: 1 } }
  });

  assert.equal(result.status, "draft_preserved");
  assert.equal(result.retryable, false);
  assert.equal(approvals, 0);
  assert.equal(state.draft.researchPlan.reaudit.status, "human_review");
  assert.equal(state.draft.status, "blocked");
  assert.deepEqual(state.draft.researchPlan.blockingReasons, ["来源无法支持该市场规模"]);
});

test("industry draft reaudit retries a transient failed targeted repair and publishes the repaired report", async () => {
  const state = createState();
  state.draft.researchPlan.repair = {
    attempted: true,
    ok: false,
    error: "Open Deep Research 调用失败：fetch failed"
  };
  const repairedReport = buildIndustryReport().replace("行业规模正文。", "经一手文件核验的行业规模正文。");
  let repairCalls = 0;
  const service = createIndustryResearchDraftReauditService({
    store: createStore(state),
    researchSourceService: {
      hydrateResearchSources: async () => Result.ok({
        ...successfulReview(),
        factFindings: [{
          severity: "high",
          quote: "行业规模正文。",
          reason: "关键规模仅依赖二手来源",
          resolved: false
        }]
      })
    },
    repairService: {
      repairDraft: async ({ report, decision }) => {
        repairCalls += 1;
        assert.equal(report, state.draft.companyIntro);
        assert.deepEqual(decision.blockingReasons, ["关键规模仅依赖二手来源"]);
        return Result.ok({
          report: repairedReport,
          review: successfulReview(),
          repair: { attempted: true, ok: true, error: "", threadId: "thread_retry" }
        });
      }
    },
    publishPort: createEntryPublishPort({
      approveDraft: async () => {
        assert.equal(state.draft.status, "ready");
        assert.equal(state.draft.companyIntro, repairedReport);
        assert.equal(state.source.parsedText, repairedReport);
        state.draft = null;
        return Result.ok({ entryId: "entry_repaired" });
      }
    })
  });

  assert.equal(isIndustryResearchDraftReauditCandidate(state.draft), true);
  const result = await service.runJob({
    job: { payload: { draftId: "draft_industry", attempt: 1 } }
  });

  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_repaired");
  assert.equal(repairCalls, 1);
});

test("industry draft reaudit gives unresolved high-risk facts one bounded finding-driven repair", async () => {
  const state = createState();
  state.draft.researchPlan.repair = {
    attempted: true,
    ok: true,
    error: "",
    threadId: "thread_first_repair"
  };
  state.draft.researchPlan.reaudit = {
    attempts: 1,
    maxAttempts: 2,
    status: "human_review",
    retryable: false
  };
  state.draft.researchPlan.factFindings = [{
    code: "unsupported_hard_fact",
    severity: "high",
    quote: "行业规模正文。",
    reason: "关键规模缺少一手来源",
    resolved: false
  }];
  const repairedReport = buildIndustryReport().replace("行业规模正文。", "现有公开材料不足以量化行业规模。");
  let repairCalls = 0;
  const service = createIndustryResearchDraftReauditService({
    store: createStore(state),
    researchSourceService: {
      hydrateResearchSources: async (_urls, options) => Result.ok(options.report === repairedReport
        ? successfulReview()
        : {
            ...successfulReview(),
            factFindings: state.draft.researchPlan.factFindings
          })
    },
    repairService: {
      repairDraft: async ({ review }) => {
        repairCalls += 1;
        assert.equal(review.factFindings[0].quote, "行业规模正文。");
        return Result.ok({
          report: repairedReport,
          review: successfulReview(),
          repair: { attempted: true, ok: true, error: "", threadId: "thread_fact_repair" }
        });
      }
    },
    publishPort: createEntryPublishPort({
      approveDraft: async () => {
        assert.equal(state.draft.companyIntro, repairedReport);
        state.draft = null;
        return Result.ok({ entryId: "entry_fact_repaired" });
      }
    }),
    maxAttempts: 2
  });

  assert.equal(isIndustryResearchDraftReauditCandidate(state.draft, { maxAttempts: 2 }), true);
  const result = await service.runJob({
    job: { payload: { draftId: "draft_industry", attempt: 2 } }
  });

  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_fact_repaired");
  assert.equal(repairCalls, 1);
});

test("industry draft reaudit keeps transient protocol failures retryable and bounded", async () => {
  const state = createState();
  const service = createIndustryResearchDraftReauditService({
    store: createStore(state),
    researchSourceService: {
      hydrateResearchSources: async () => Result.ok({
        ...successfulReview(),
        pages: [],
        relevanceError: "模型未返回可执行的报告完整性判断",
        reportIntegrity: {
          available: false,
          complete: false,
          blocking: true,
          confidence: 0,
          findings: [],
          reason: "模型未返回可执行的报告完整性判断"
        }
      })
    },
    publishPort: createEntryPublishPort({
      approveDraft: async () => assert.fail("must preserve the draft")
    }),
    maxAttempts: 2
  });

  const first = await service.runJob({
    job: { payload: { draftId: "draft_industry", attempt: 1 } }
  });
  assert.equal(first.retryable, true);
  assert.equal(isIndustryResearchDraftReauditCandidate(state.draft, { maxAttempts: 2 }), true);

  const second = await service.runJob({
    job: { payload: { draftId: "draft_industry", attempt: 2 } }
  });
  assert.equal(second.retryable, false);
  assert.equal(state.draft.researchPlan.reaudit.attempts, 2);
  assert.equal(isIndustryResearchDraftReauditCandidate(state.draft, { maxAttempts: 2 }), false);
});

test("industry draft reaudit depends only on the narrow Entry publish port", () => {
  for (const filename of [
    "industry-research-draft-reaudit-service.js",
    "industry-research-draft-reaudit-runner.js",
    "industry-research-draft-reaudit-worker-service.js"
  ]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "report", filename), "utf8");
    assert.doesNotMatch(source, /entryWorkflowService/);
  }
});

function createState() {
  const draft = {
    id: "draft_industry",
    title: "测试行业",
    type: "行业",
    companyIntro: buildIndustryReport(),
    researchTemplate: "industry_overview",
    researchPlan: {
      template: "industry_overview",
      planning: {
        sections: [{ id: "s_definition", title: "行业定义", claimRisk: "medium" }]
      },
      autoPublishEligible: false,
      blockingReasons: ["行业研究证据审计服务不可用"]
    },
    sourceIds: ["source_industry"]
  };
  return {
    draft,
    source: {
      id: "source_industry",
      title: "测试行业 Deep Research",
      parsedText: draft.companyIntro,
      publicPages: []
    }
  };
}

function createStore(state) {
  return {
    readDraftById: async () => state.draft,
    readSourcesByIds: async () => state.source ? [state.source] : [],
    commitIngestResultState: async ({ draft, source }) => {
      state.draft = draft;
      if (source) state.source = source;
      return Result.ok({ draftId: draft.id, sourceId: source?.id || "" });
    }
  };
}

function successfulReview() {
  return {
    pages: [{
      url: "https://example.com/report",
      title: "行业报告",
      rawText: "可核验行业资料。".repeat(40),
      rawMarkdown: "可核验行业资料。".repeat(40)
    }],
    rejectedPages: [],
    relevanceReviews: [{ index: 0, relevant: true, confidence: 0.95 }],
    relevanceError: "",
    sectionCoverage: {
      total: 1,
      covered: 1,
      sections: [{ sectionId: "s_definition", title: "行业定义", covered: true }]
    },
    factFindings: [],
    attempts: [],
    failures: [],
    reportIntegrity: {
      available: true,
      skipped: false,
      complete: true,
      blocking: false,
      confidence: 0.96,
      findings: []
    }
  };
}

function buildIndustryReport() {
  return [
    "# 摘要",
    "摘要正文。",
    "# 行业定义",
    "行业定义正文。",
    "# 行业规模",
    "行业规模正文。",
    "# 产业链结构",
    "产业链结构正文。",
    "# 主要玩家",
    "主要玩家正文。",
    "# 市场趋势",
    "市场趋势正文。",
    "# 技术变化",
    "技术变化正文。",
    "# 政策环境",
    "政策环境正文。",
    "# 投资机会",
    "投资机会正文。",
    "# 风险因素",
    "风险因素正文。",
    "# 参考来源",
    "扩展正文。".repeat(240),
    "https://example.com/report"
  ].join("\n\n");
}
