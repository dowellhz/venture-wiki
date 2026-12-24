const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIndustryResearchService,
  buildIndustryResearchPrompt
} = require("../report/industry-research-service.js");

test("industry research prompt requires standard wiki sections", () => {
  const prompt = buildIndustryResearchPrompt("具身智能");
  assert.match(prompt, /# 行业定义/);
  assert.match(prompt, /# 行业规模/);
  assert.match(prompt, /# 投资机会/);
  assert.match(prompt, /# 参考来源/);
  assert.match(prompt, /# 参考来源 只能列出带 URL 的来源/);
  assert.match(prompt, /# 待核验参考/);
});

test("industry research prompt appends user requirements", () => {
  const prompt = buildIndustryResearchPrompt("High Bandwidth Flash", "technical", [
    "参考来源必须给出 URL",
    "没有 URL 的论文只能写入待核验参考"
  ]);
  assert.match(prompt, /# 代表论文与项目/);
  assert.match(prompt, /- 参考来源必须给出 URL/);
  assert.match(prompt, /- 没有 URL 的论文只能写入待核验参考/);
});

test("industry research persists planning and uses query groups in the generation prompt", async () => {
  let receivedPrompt = "";
  const planning = {
    version: 1,
    status: "generated",
    objective: "研究国产算力下的单位 Token 成本",
    scope: { included: ["国产芯片"], excluded: [], geography: ["中国"], timeHorizon: "未来三年" },
    definitions: [],
    questions: [{
      id: "q1",
      question: "软硬件协同如何降低单位 Token 成本？",
      importance: "high",
      evidenceTypes: ["官方技术文档"]
    }],
    sections: [{
      id: "s_custom",
      title: "编译器与算子协同",
      templateSection: "核心原理",
      questionIds: ["q1"],
      requiredEvidence: ["官方技术文档"],
      claimRisk: "high"
    }],
    queryGroups: [{
      id: "search_custom",
      sectionIds: ["s_custom"],
      queries: ["国产 AI 芯片 编译器 算子 大模型推理"],
      preferredSourceTypes: ["official"]
    }],
    entities: [],
    templateCoverage: { complete: true }
  };
  const service = createIndustryResearchService({
    researchPlanService: {
      planResearchWithFallback: async () => ({
        ok: true,
        plan: planning,
        model: "reasoning-model",
        durationMs: 1200
      })
    },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        receivedPrompt = prompt;
        return {
          threadId: "thread_planned",
          report: buildTechnicalReport(),
          sources: [],
          figures: []
        };
      }
    }
  });

  const result = await service.researchIndustry("国产算力 Token 效率", { researchTemplate: "technical" });

  assert.match(receivedPrompt, /编译器与算子协同/);
  assert.match(receivedPrompt, /国产 AI 芯片 编译器 算子 大模型推理/);
  assert.match(receivedPrompt, /不得只重复搜索完整报告标题/);
  assert.equal(result.researchPlan.planning, planning);
  assert.equal(result.researchPlan.planningMode, "generated");
  assert.equal(result.researchPlan.planningModel, "reasoning-model");
  assert.equal(result.researchPlan.planningDurationMs, 1200);
});

test("industry research audits a bounded missing-checkpoint recovery", async () => {
  const audits = [];
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        threadId: "thread_new",
        runId: "run_new",
        previousThreadId: "thread_old",
        previousRunId: "run_old",
        recoveredFromMissingCheckpoint: true,
        recoveryCount: 1,
        report: buildTechnicalReport(),
        sources: [],
        figures: []
      })
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  await service.researchIndustry("Checkpoint 恢复研究", { researchTemplate: "technical" });

  const recoveryAudit = audits.find((event) => (
    event.type === "industry.research.checkpoint_recovered"
  ));
  assert.equal(recoveryAudit.detail.recoveryCount, 1);
  assert.equal(recoveryAudit.detail.previousThreadId, "thread_old");
  assert.equal(recoveryAudit.detail.threadId, "thread_new");
});

test("industry research publishes complete model-only reports with non-blocking warnings", async () => {
  const audits = [];
  let researchCalls = 0;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        return {
          threadId: "thread_without_sources",
          assistantId: "Deep Researcher",
          report: buildTechnicalReport(),
          sources: [],
          figures: [],
          execution: {
            observable: true,
            successfulResearchCalls: 0,
            failedToolCalls: [],
            pendingToolCalls: []
          }
        };
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-25T00:00:00.000Z"
  });

  const result = await service.researchIndustry("TileLang", { researchTemplate: "technical" });

  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.requiresHumanReview, false);
  assert.match(result.text, /# 核心原理/);
  assert.deepEqual(result.researchPlan.blockingReasons, []);
  assert.ok(result.researchPlan.warnings.some((reason) => /相关性检查不可用/.test(reason)));
  assert.ok(result.researchPlan.warnings.some((reason) => /可核验来源/.test(reason)));
  assert.equal(researchCalls, 1);
  assert.equal(audits.at(-1).type, "industry.research.complete");
});

test("industry research auto publishes a complete report when relevance audit ran but accepted no pages", async () => {
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        threadId: "thread_rejected_sources",
        report: buildTechnicalReport(),
        sources: [{ url: "https://vendor.example.com" }],
        figures: [],
        execution: {
          observable: true,
          successfulResearchCalls: 1,
          failedToolCalls: [],
          pendingToolCalls: []
        }
      })
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async () => ({
        ok: true,
        pages: [],
        rejectedPages: [{ url: "https://vendor.example.com" }],
        relevanceReviews: [{ index: 0, relevant: false, reason: "未直接讨论完整标题" }],
        relevanceError: "",
        sectionCoverage: { total: 9, covered: 0, sections: [] },
        attempts: [],
        failures: [],
        reportIntegrity: completeReportIntegrity()
      })
    }
  });

  const result = await service.researchIndustry("国产算力 Token 效率", { researchTemplate: "technical" });

  assert.equal(result.autoPublishEligible, true);
  assert.deepEqual(result.researchPlan.blockingReasons, []);
  assert.ok(result.researchPlan.warnings.some((reason) => /未抓取到可核验来源/.test(reason)));
});

test("industry research prefetches URL seeds and gives verified evidence to ODR", async () => {
  let receivedPrompt = "";
  const verifiedPage = {
    url: "https://github.com/tile-ai/TileRT",
    title: "tile-ai/TileRT repository metadata",
    rawText: "README fetch status: fetched\nReleases returned: 6\nIssues returned: 31\nContributors returned: 4\n".repeat(3),
    rawMarkdown: "README fetch status: fetched\nReleases returned: 6\nIssues returned: 31\nContributors returned: 4\n".repeat(3),
    fetchStatus: "fetched",
    httpStatus: 200,
    fetchedAt: "2026-07-25T00:00:00.000Z",
    contentHash: "a".repeat(64),
    sourceKind: "github_repository"
  };
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        receivedPrompt = prompt;
        return {
          threadId: "thread_with_seed",
          assistantId: "Deep Researcher",
          report: buildTechnicalReport(),
          sources: [{ url: verifiedPage.url }],
          figures: []
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({
        ok: true,
        pages: [verifiedPage],
        attempts: [{ url: verifiedPage.url, fetchStatus: "fetched" }]
      }),
      hydrateResearchSources: async () => ({
        ok: true,
        pages: [verifiedPage],
        attempts: [{ url: verifiedPage.url, fetchStatus: "fetched" }],
        failures: [],
        reportIntegrity: completeReportIntegrity()
      })
    },
    now: () => "2026-07-25T00:00:00.000Z"
  });

  const result = await service.researchIndustry(
    "TileRT 研究 https://github.com/tile-ai/TileRT",
    { researchTemplate: "technical" }
  );

  assert.match(receivedPrompt, /以下内容由系统在研究开始前确定性抓取并归档/);
  assert.match(receivedPrompt, /README fetch status: fetched/);
  assert.match(receivedPrompt, /内容哈希：a{64}/);
  assert.equal(result.publicPages.length, 1);
  assert.equal(result.researchPlan.seedSourceCount, 1);
  assert.equal(result.researchPlan.sourceFetchAttempts.length, 1);
});

test("industry research continues through ODR when an explicit seed URL cannot be fetched", async () => {
  let odrCalled = false;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        odrCalled = true;
        return {
          threadId: "thread_seed_fallback",
          report: buildTechnicalReport(),
          sources: [],
          figures: []
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({
        ok: false,
        error: "输入中的 URL 未抓取到可核验正文",
        pages: [],
        attempts: [{ url: "https://example.com/missing", fetchStatus: "failed" }]
      })
    }
  });

  const result = await service.researchIndustry(
    "研究 https://example.com/missing",
    { researchTemplate: "technical" }
  );
  assert.equal(odrCalled, true);
  assert.equal(result.autoPublishEligible, true);
  assert.ok(result.researchPlan.warnings.some((warning) => /种子来源抓取失败/.test(warning)));
});

test("industry research validates post-hoc URLs and runs one grounded repair", async () => {
  let hydrationCalls = 0;
  let researchCalls = 0;
  const verifiedPage = {
    url: "https://github.com/tile-ai/TileRT",
    title: "Verified source",
    rawText: "已抓取且可核验的来源正文。".repeat(20),
    rawMarkdown: "已抓取且可核验的来源正文。".repeat(20),
    fetchStatus: "fetched",
    httpStatus: 200,
    fetchedAt: "2026-07-26T00:00:00.000Z",
    contentHash: "b".repeat(64),
    sourceKind: "public_webpage"
  };
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        return {
          threadId: `thread_${researchCalls}`,
          report: buildTechnicalReport(),
          sources: [],
          figures: [],
          execution: {
            observable: true,
            successfulResearchCalls: 0,
            failedToolCalls: [],
            pendingToolCalls: []
          }
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async (sources, options) => {
        hydrationCalls += 1;
        assert.ok(sources.some((source) => source.url === verifiedPage.url));
        assert.equal(sources[0].candidateOrigin, "formal_reference");
        return {
          ok: true,
          pages: [verifiedPage, ...(options.verifiedPages || [])],
          attempts: [],
          failures: [],
          reportIntegrity: completeReportIntegrity()
        };
      }
    }
  });

  const result = await service.researchIndustry(
    "没有种子 URL 的研究",
    { researchTemplate: "technical" }
  );

  assert.equal(researchCalls, 2);
  assert.equal(hydrationCalls, 2);
  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.researchPlan.evidenceMode, "verified_source_repair");
  assert.equal(result.researchPlan.repair.attempted, true);
  assert.equal(result.researchPlan.repair.ok, true);
});

test("industry research repairs a grounded report-integrity finding before auto publishing", async () => {
  let researchCalls = 0;
  let hydrationCalls = 0;
  const verifiedPage = {
    url: "https://github.com/tile-ai/TileRT",
    title: "Verified source",
    rawText: "已抓取且可核验的技术来源正文。".repeat(20),
    rawMarkdown: "已抓取且可核验的技术来源正文。".repeat(20),
    fetchStatus: "fetched",
    contentHash: "c".repeat(64)
  };
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        researchCalls += 1;
        if (researchCalls === 2) assert.match(prompt, /必须修复：未来演进：句子中途结束/);
        return {
          threadId: `integrity_${researchCalls}`,
          report: buildTechnicalReport(),
          sources: [{ url: verifiedPage.url }],
          figures: [],
          execution: {
            observable: true,
            successfulResearchCalls: 1,
            failedToolCalls: [],
            pendingToolCalls: []
          }
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async () => {
        hydrationCalls += 1;
        return {
          ok: true,
          pages: [verifiedPage],
          attempts: [],
          failures: [],
          reportIntegrity: hydrationCalls === 1
            ? {
                available: true,
                complete: false,
                blocking: true,
                confidence: 0.95,
                findings: [{ code: "truncated_section", section: "未来演进", reason: "句子中途结束" }]
              }
            : completeReportIntegrity()
        };
      }
    }
  });

  const result = await service.researchIndustry("完整性修复研究", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.researchPlan.reportIntegrity.blocking, false);
  assert.equal(result.researchPlan.repair.ok, true);
});

test("industry research preserves an interrupted generation as a retryable visible draft", async () => {
  const audits = [];
  const context = {
    researchTemplate: "technical",
    checkpointData: { openDeepResearch: { threadId: "thread_interrupted", runId: "run_interrupted" } }
  };
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        const error = new Error("模型执行失败");
        error.code = "ODR_EXECUTION_FAILED";
        throw error;
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.researchIndustry("Agent OS", context);

  assert.equal(result.autoPublishEligible, false);
  assert.equal(result.requiresHumanReview, true);
  assert.equal(result.researchPlan.generation.status, "interrupted");
  assert.equal(result.researchPlan.openDeepResearch.runId, "run_interrupted");
  assert.match(result.text, /后台将自动继续/);
  assert.equal(audits.some((event) => event.type === "industry.research.step_failed"), true);
  assert.equal(audits.some((event) => event.type === "industry.research.interrupted_draft_preserved"), true);
});

function buildTechnicalReport() {
  return [
    "# 摘要",
    "基于已抓取的官方仓库资料形成摘要。",
    "# 技术定义",
    "技术定义正文。",
    "# 问题背景",
    "问题背景正文。",
    "# 核心原理",
    "核心原理正文。",
    "# 技术路线",
    "技术路线正文。",
    "# 代表论文与项目",
    "代表项目正文。",
    "# 成熟度评估",
    "成熟度正文。",
    "# 技术瓶颈",
    "技术瓶颈正文。",
    "# 应用场景",
    "应用场景正文。",
    "# 未来演进",
    "未来演进正文。",
    "# 参考来源",
    "https://github.com/tile-ai/TileRT",
    "已抓取来源正文。".repeat(240)
  ].join("\n\n");
}

function completeReportIntegrity() {
  return {
    available: true,
    skipped: false,
    complete: true,
    blocking: false,
    confidence: 0.98,
    findings: []
  };
}
