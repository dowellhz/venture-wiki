"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const {
  checkpointMeetingSumStage,
  restoreMeetingSumStage
} = require("./meeting-sum-checkpoint-service.js");
const { createMeetingSumModelContext } = require("./meeting-sum-model-context.js");

class AnalyzeDocumentStep extends PipelineStep {
  constructor(deps) {
    super("analyze-document");
    this.modelService = deps.modelService;
    this.materialDigestService = deps.materialDigestService;
  }

  async process(context) {
    const restored = restoreMeetingSumStage(context, "document-analyzed");
    if (restored) return { ...context, ...restored };
    context.onProgress?.({
      stage: "analyze-document",
      message: "正在抽取公司事实并逐页整理 PDF 内容。"
    });
    const digest = await this.materialDigestService.extract({
      request: context.request,
      document: context.document
    }, createMeetingSumModelContext(context));
    if (!digest.ok) return stop(context, digest);
    const result = await this.modelService.analyzeDocument({
      request: context.request,
      document: context.document,
      materialDigest: digest.digest
    }, createMeetingSumModelContext(context));
    if (!result.ok) return stop(context, result);
    const artifacts = {
      documentAnalysis: result.analysis,
      materialDigest: digest.digest
    };
    await checkpointMeetingSumStage(context, "document-analyzed", artifacts);
    return {
      ...context,
      ...artifacts
    };
  }
}

function stop(context, result) {
  return { ...context, result, shouldStop: true };
}

module.exports = { AnalyzeDocumentStep };
