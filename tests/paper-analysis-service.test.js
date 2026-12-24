"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPaperAnalysisService
} = require("../industry-paper/paper-analysis-service.js");

test("paper analysis uses Open Deep Research and cleans up its thread", async () => {
  const requests = [];
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (request) => {
        requests.push(request);
        return {
          report: "# 这篇论文讲了什么\nODR 深度研究报告",
          threadId: "thread_paper",
          assistantId: "Deep Researcher"
        };
      }
    }
  });

  const result = await service.analyzePaper({
    paperMetadata: { title: "Test Paper" },
    parsedPaper: { pages: [{ page: 1, text: "evidence" }] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "local_open_deep_research");
  assert.equal(result.threadId, "thread_paper");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].cleanupThread, true);
  assert.equal(requests[0].preserveResumableThread, true);
});

test("paper analysis restores a completed research artifact without creating another thread", async () => {
  let researchCalls = 0;
  const context = {
    jobId: "job_paper_restore",
    checkpointData: {},
    checkpoint: async (patch) => {
      context.checkpointData = { ...context.checkpointData, ...patch };
    }
  };
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      getRevision: () => "http://research:agent-v1",
      runResearch: async () => {
        researchCalls += 1;
        return {
          report: "# 研究结果\n" + "已完成的论文研究正文。".repeat(80),
          sources: [{ title: "source", url: "https://example.com/source", summary: "evidence" }],
          threadId: `thread_${researchCalls}`,
          assistantId: "agent-v1",
          model: "research-model"
        };
      }
    }
  });
  const input = {
    paperId: "paper_restore",
    paperMetadata: { title: "Restore Paper" },
    parsedPaper: { text: "paper body", pages: [{ page: 1, text: "paper body" }] }
  };

  const first = await service.analyzePaper(input, context);
  const second = await service.analyzePaper(input, context);

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.checkpointRestored, true);
  assert.equal(second.report, first.report);
  assert.deepEqual(second.sources, [{ title: "source", url: "https://example.com/source", searchSummary: "evidence" }]);
  assert.equal(researchCalls, 1);
  assert.equal(context.checkpointData.paperResearch.completedStages[0], "researched");
  assert.equal(context.checkpointData.paperResearch.artifactsByStage.researched.report, first.report);
  assert.equal(
    context.checkpointData.paperResearch.artifactsByStage.researched.evidenceBundle.schemaVersion,
    1
  );
  assert.equal(
    context.checkpointData.paperResearch.artifactsByStage.researched.evidenceArtifactRef.kind,
    "research-evidence-bundle"
  );
});

test("paper analysis invalidates its completed research artifact when the input changes", async () => {
  let researchCalls = 0;
  const requests = [];
  const context = {
    jobId: "job_paper_change",
    checkpointData: {},
    checkpoint: async (patch) => {
      context.checkpointData = { ...context.checkpointData, ...patch };
    }
  };
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      getRevision: () => "http://research:agent-v1",
      runResearch: async (request) => {
        requests.push(request);
        return {
          report: `# 研究结果\n第 ${++researchCalls} 次研究。` + "正文。".repeat(100)
        };
      }
    }
  });
  const input = {
    paperId: "paper_change",
    paperMetadata: { title: "Changing Paper" },
    parsedPaper: { text: "paper body" }
  };

  await service.analyzePaper(input, context);
  context.checkpointData.openDeepResearch = {
    threadId: "thread_stale",
    runId: "run_stale"
  };
  const changed = await service.analyzePaper({ ...input, userFocus: "重点解释工程实现" }, context);

  assert.equal(changed.ok, true);
  assert.equal(changed.checkpointRestored, undefined);
  assert.equal(researchCalls, 2);
  assert.equal(requests[1].resume, null);
});

test("paper analysis stays unavailable instead of falling back to direct LLM generation", async () => {
  let directModelCalls = 0;
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => false
    },
    fallbackProvider: {
      isEnabled: () => true,
      runPaperAnalysis: async () => {
        directModelCalls += 1;
        return { report: "direct model report" };
      }
    }
  });

  const result = await service.analyzePaper({
    paperMetadata: { title: "Test Paper" },
    parsedPaper: { pages: [{ page: 1, text: "evidence" }] }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /Open Deep Research 未启用/);
  assert.equal(directModelCalls, 0);
  assert.equal(service.isEnabled(), false);
});

test("paper analysis preserves retryable ODR timeout metadata", async () => {
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        ok: false,
        code: "OPEN_DEEP_RESEARCH_TIMEOUT",
        retryable: true,
        error: "Open Deep Research 研究超时，checkpoint 已保留，可直接重试"
      })
    }
  });

  const result = await service.analyzePaper({
    paperMetadata: { title: "Timeout Paper" },
    parsedPaper: { text: "paper body" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "OPEN_DEEP_RESEARCH_TIMEOUT");
  assert.equal(result.retryable, true);
});

test("paper analysis repair also uses Open Deep Research", async () => {
  const requests = [];
  const service = createPaperAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (request) => {
        requests.push(request);
        return { report: "# 这篇论文讲了什么\n修复后的 ODR 报告" };
      }
    }
  });

  const result = await service.repairPaperAnalysis({
    paperMetadata: { title: "Test Paper" },
    draftReport: "incomplete",
    quality: { missingSections: ["技术分析与实现讲解"] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "local_open_deep_research");
  assert.equal(requests[0].cleanupThread, true);
});
