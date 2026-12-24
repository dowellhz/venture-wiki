"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildPaperAnalysisPrompt, buildPaperAnalysisRepairPrompt } = require("./paper-analysis-report-builder.js");
const { createPaperResearchCheckpointService } = require("./paper-research-checkpoint-service.js");
const { normalizeText } = require("./paper-utils.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");

function createPaperAnalysisService({
  openDeepResearchClient,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  function isEnabled() {
    return Boolean(openDeepResearchClient?.isEnabled?.());
  }

  async function analyzePaper(input = {}, context = {}) {
    const engine = "local_open_deep_research";
    const checkpoint = createPaperResearchCheckpointService({
      input,
      context,
      modelRevision: String(openDeepResearchClient?.getRevision?.() || "configured-open-deep-research"),
      now
    });
    let restored = checkpoint.restore("researched");
    if (restored?.report) {
      if (!restored.evidenceBundle || !restored.evidenceArtifactRef) {
        const restoredEvidence = buildPaperEvidenceArtifact(input, restored.sources, checkpoint);
        restored = {
          ...restored,
          evidenceBundle: restoredEvidence.bundle,
          evidenceArtifactRef: restoredEvidence.artifactRef
        };
        await checkpoint.save("researched", restored);
      }
      context.reportProgress?.({
        stage: "paper-analysis",
        stageIndex: 4,
        message: "已恢复完成的论文研究结果。",
        detail: "研究正文和来源已从 checkpoint 恢复，不再创建新的研究线程。"
      });
      await audit.record("industry.paper.analysis.restored", {
        paperId: input.paperId || "",
        paperTitle: input.paperMetadata?.title || "",
        reportLength: restored.report.length,
        sourceCount: restored.sources?.length || 0,
        restoredAt: now()
      });
      return Result.ok({ ...restored, engine, checkpointRestored: true });
    }
    const prompt = buildPaperAnalysisPrompt(input);
    await audit.record("industry.paper.analysis.start", {
      paperId: input.paperId || "",
      paperTitle: input.paperMetadata?.title || "",
      industryTitle: input.industryTitle || "",
      engine,
      startedAt: now()
    });
    context.reportProgress?.({
      stage: "paper-analysis",
      stageIndex: 4,
      message: "正在生成论文解读。",
      detail: "本地 open deep research 会结合论文正文、页码证据和外部资料生成报告。"
    });
    if (!isEnabled()) return Result.fail("Open Deep Research 未启用，无法生成论文解读");
    const result = await runOpenDeepResearch(prompt, context, {
      resume: checkpoint.canResumeExternalState()
        ? context.checkpointData?.openDeepResearch
        : null,
      waitMessage: "正在等待论文解读完成。",
      waitDetail: "本地 open deep research 正在运行。"
    });
    if (result?.ok === false) {
      await checkpoint.saveFailure(result.error || "论文解读模型调用失败", { nextStep: "researched" });
      return Result.fail(result.error || "论文解读模型调用失败", {
        retryable: Boolean(result.retryable),
        code: result.code || ""
      });
    }
    const report = normalizeText(result?.report || result?.markdown || result?.text);
    if (!report) {
      await checkpoint.saveFailure("论文解读模型未返回报告正文", { nextStep: "researched" });
      return Result.fail("论文解读模型未返回报告正文");
    }
    const evidenceArtifact = buildPaperEvidenceArtifact(input, result?.sources, checkpoint);
    const completed = {
      report,
      sources: Array.isArray(result?.sources) ? result.sources : [],
      threadId: result?.threadId || "",
      assistantId: result?.assistantId || "",
      model: result?.model || "",
      evidenceBundle: evidenceArtifact.bundle,
      evidenceArtifactRef: evidenceArtifact.artifactRef
    };
    await checkpoint.save("researched", completed);
    await audit.record("industry.paper.analysis.complete", {
      paperId: input.paperId || "",
      paperTitle: input.paperMetadata?.title || "",
      reportLength: report.length,
      sourceCount: Array.isArray(result?.sources) ? result.sources.length : 0,
      threadId: result?.threadId || "",
      completedAt: now()
    });
    return Result.ok({ ...completed, engine });
  }

  async function repairPaperAnalysis(input = {}, context = {}) {
    const prompt = buildPaperAnalysisRepairPrompt(input);
    await audit.record("industry.paper.analysis.repair.start", {
      paperTitle: input.paperMetadata?.title || "",
      missingSections: input.quality?.missingSections || [],
      writingStyleIssues: input.quality?.writingStyleIssues || [],
      startedAt: now()
    });
    context.reportProgress?.({
      stage: "paper-analysis",
      stageIndex: 4,
      message: "正在修复论文解读的表达与结构。",
      detail: "首次报告未达到面向读者的成品要求，正在定点重写。"
    });
    if (!isEnabled()) return Result.fail("Open Deep Research 未启用，无法修复论文解读");
    const result = await runOpenDeepResearch(prompt, context, {
      waitMessage: "正在等待论文解读表达修复完成。",
      waitDetail: "本地 open deep research 正在重写面向读者的报告。"
    });
    if (result?.ok === false) {
      return Result.fail(result.error || "论文解读栏目修复模型调用失败", {
        retryable: Boolean(result.retryable),
        code: result.code || ""
      });
    }
    const report = normalizeText(result?.report || result?.markdown || result?.text);
    if (!report) return Result.fail("论文解读栏目修复未返回报告正文");
    await audit.record("industry.paper.analysis.repair.complete", {
      paperTitle: input.paperMetadata?.title || "",
      reportLength: report.length,
      threadId: result?.threadId || "",
      completedAt: now()
    });
    return Result.ok({
      report,
      sources: Array.isArray(result?.sources) ? result.sources : [],
      threadId: result?.threadId || "",
      assistantId: result?.assistantId || "",
      engine: "local_open_deep_research",
      model: result?.model || ""
    });
  }

  async function runOpenDeepResearch(prompt, context, {
    resume = null,
    waitMessage,
    waitDetail
  } = {}) {
    return openDeepResearchClient.runResearch({
      prompt,
      signal: context.signal,
      checkpoint: context.checkpoint,
      resume,
      cleanupThread: true,
      preserveResumableThread: true,
      onHeartbeat: (heartbeat = {}) => {
        context.reportProgress?.({
          stage: "paper-analysis",
          stageIndex: 4,
          message: waitMessage,
          detail: heartbeat.threadId ? `thread ${heartbeat.threadId}` : waitDetail
        });
      }
    });
  }

  return { isEnabled, analyzePaper, repairPaperAnalysis, buildPaperAnalysisPrompt, buildPaperAnalysisRepairPrompt };
}

function buildPaperEvidenceArtifact(input, sources, checkpoint) {
  const sourceList = Array.isArray(sources) ? sources : [];
  const state = checkpoint.current();
  return createEvidenceBundleArtifact({
    inputRevision: state.inputRevision,
    collectedAt: state.createdAt,
    subject: {
      kind: "industry-paper",
      id: input.paperId || undefined,
      name: input.paperMetadata?.title || input.industryTitle || "paper"
    },
    provenance: {
      producer: "industry-paper",
      strategy: "open-deep-research",
      providers: ["local-open-deep-research"],
      designVersion: state.designVersion,
      promptVersion: state.promptVersion,
      modelRevision: state.modelRevision
    },
    sources: sourceList,
    completeness: {
      status: sourceList.length ? "collected" : "partial",
      gaps: sourceList.length ? [] : ["外部研究未返回来源"]
    },
    budget: { modelCalls: 1 }
  });
}

module.exports = {
  createPaperAnalysisService
};
