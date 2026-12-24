"use strict";

const { Result } = require("../shared/result.js");
const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildPaperAnalysisRepairPrompt } = require("./paper-analysis-report-builder.js");
const { PAPER_INTERPRETATION_CONTRACT_VERSION } = require("./paper-interpretation-contract.js");
const { normalizeText } = require("./paper-utils.js");
const {
  PAPER_FINALIZATION_PIPELINE_DEFINITION
} = require("./paper-pipeline-definitions.js");

const FINALIZATION_DESIGN_VERSION = PAPER_FINALIZATION_PIPELINE_DEFINITION.designVersion;
const FINALIZATION_PROMPT_VERSION = PAPER_INTERPRETATION_CONTRACT_VERSION;

function createPaperFinalizationService({
  textModelService,
  getModelRevision = () => "configured-main-model",
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  function isEnabled() {
    return Boolean(textModelService?.isEnabled?.());
  }

  async function finalizePaperAnalysis(input = {}, context = {}) {
    if (!isEnabled()) return Result.fail("论文成稿模型未启用");
    const checkpoint = createFinalizationCheckpoint(input, context, now, getModelRevision);
    const restored = checkpoint.restore("finalized");
    if (restored?.report) {
      return Result.ok({
        report: restored.report,
        model: restored.model || "",
        engine: "configured_text_model",
        checkpointRestored: true
      });
    }
    context.reportProgress?.({
      stage: "paper-finalization",
      stageIndex: 5,
      message: "研究已完成，正在整理为读者可直接阅读的论文解读。",
      detail: "主模型将研究事实整理到固定栏目，并统一为解释式语气。"
    });
    await audit.record("industry.paper.finalization.start", {
      paperId: input.paperId || "",
      paperTitle: input.paperMetadata?.title || "",
      researchReportLength: normalizeText(input.draftReport).length,
      startedAt: now()
    });
    const generated = await textModelService.generateText({
      label: "论文解读成稿",
      operation: "industry_paper_finalization",
      prompt: buildFinalizationPrompt(input),
      temperature: 0.1,
      maxTokens: 12000,
      timeoutMs: 300000,
      maxAttempts: 2,
      usageDomain: "industry_paper",
      usageType: "论文解读成稿",
      auditMeta: {
        paperId: input.paperId || "",
        title: input.paperMetadata?.title || "",
        contractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION
      }
    }, context);
    if (!generated.ok) {
      await checkpoint.saveFailure(generated.error || "论文成稿失败", { nextStep: "finalized" });
      await audit.record("industry.paper.finalization.failed", {
        paperId: input.paperId || "",
        paperTitle: input.paperMetadata?.title || "",
        error: String(generated.error || "论文成稿失败"),
        failedAt: now()
      });
      return generated;
    }
    const report = normalizeText(generated.text);
    if (!report) {
      const failure = Result.fail("论文成稿模型未返回报告正文");
      await checkpoint.saveFailure(failure.error, { nextStep: "finalized" });
      return failure;
    }
    await checkpoint.save("finalized", {
      report,
      model: generated.model || "",
      contractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION
    });
    await audit.record("industry.paper.finalization.complete", {
      paperId: input.paperId || "",
      paperTitle: input.paperMetadata?.title || "",
      reportLength: report.length,
      model: generated.model || "",
      completedAt: now()
    });
    return Result.ok({
      report,
      model: generated.model || "",
      engine: "configured_text_model"
    });
  }

  return { isEnabled, finalizePaperAnalysis };
}

function createFinalizationCheckpoint(input, context, now, getModelRevision) {
  return createPipelineStageCheckpointService({
    context,
    namespace: "paperFinalization",
    taskId: input.paperId || context.jobId || "paper",
    inputRevision: buildPipelineInputRevision({
      paperMetadata: input.paperMetadata || {},
      draftReport: input.draftReport || "",
      researchSources: compactFinalizationSources(input.researchSources),
      userFocus: input.userFocus || ""
    }),
    modelRevision: String(getModelRevision?.() || "configured-main-model"),
    designVersion: FINALIZATION_DESIGN_VERSION,
    promptVersion: FINALIZATION_PROMPT_VERSION,
    stages: PAPER_FINALIZATION_PIPELINE_DEFINITION.checkpointStages,
    budget: PAPER_FINALIZATION_PIPELINE_DEFINITION.budget,
    now
  });
}

function buildFinalizationPrompt(input = {}) {
  const sources = compactFinalizationSources(input.researchSources);
  return [
    buildPaperAnalysisRepairPrompt(input),
    sources.length ? `\n研究阶段已核验的外部来源（只保留与正文结论相关的来源）：\n${JSON.stringify(sources, null, 2)}` : ""
  ].filter(Boolean).join("\n");
}

function compactFinalizationSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).slice(0, 40).map((source) => ({
    title: String(source?.title || source?.name || "").trim(),
    url: String(source?.url || source?.href || source?.link || "").trim()
  })).filter((source) => source.title || source.url);
}

module.exports = {
  FINALIZATION_DESIGN_VERSION,
  buildFinalizationPrompt,
  compactFinalizationSources,
  createPaperFinalizationService
};
