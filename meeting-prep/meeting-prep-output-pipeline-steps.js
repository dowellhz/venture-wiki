"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { inspectSupplementalMaterialAnalysis } = require("./meeting-prep-material-analysis-service.js");
const {
  checkpointMeetingPrepFailure,
  checkpointMeetingPrepStage,
  restoreMeetingPrepStage
} = require("./meeting-prep-resource-checkpoint-service.js");

class BuildBriefStep extends PipelineStep {
  constructor(deps) {
    super("build-brief");
    this.briefBuilder = deps.briefBuilder;
    this.synthesizer = deps.synthesizer;
  }

  async process(context) {
    const restored = restoreMeetingPrepStage(context, "brief-built");
    if (restored) return { ...context, ...restored };
    reportProgress(context, {
      stage: "brief-synthesis", stageIndex: 4, status: "running",
      message: "正在综合研究材料并生成会前报告。"
    });
    let brief = await this.briefBuilder.buildBrief(context, this.synthesizer);
    const materialQuality = inspectSupplementalMaterialAnalysis(brief);
    if (!materialQuality.ok && typeof this.briefBuilder.repairBrief === "function") {
      reportProgress(context, {
        stage: "brief-synthesis", stageIndex: 4, status: "repairing",
        message: "补充材料分析未达到质量门，正在自动定点修正。"
      });
      try {
        brief = await this.briefBuilder.repairBrief(
          context, brief, this.synthesizer, materialQuality.findings
        );
      } catch (error) {
        context.gaps.push({
          domain: "supplementalMaterialAnalysis",
          severity: "warn",
          reason: error.message || String(error)
        });
      }
    }
    reportProgress(context, {
      stage: "brief-synthesis",
      stageIndex: 4,
      status: brief.researchTrace?.synthesis?.degraded ? "degraded" : "completed",
      message: brief.researchTrace?.synthesis?.degraded
        ? "结构化摘要生成失败，已保留完整研究正文并转入定点质量修复。"
        : "会前报告结构化生成完成。"
    });
    await checkpointMeetingPrepStage(context, "brief-built", { brief, gaps: context.gaps });
    return { ...context, brief };
  }
}

class PersistBestDraftStep extends PipelineStep {
  constructor(deps) {
    super("persist-best-draft");
    this.repository = deps.repository;
  }

  async process(context) {
    const restored = restoreMeetingPrepStage(context, "best-draft-persisted");
    if (restored?.bestDraftVersion) return { ...context, ...restored };
    const retained = await retainBrief(this.repository, {
      ...context.brief,
      status: "draft",
      recovery: { stage: "quality-gate", retryable: true }
    });
    if (!retained.ok) {
      await checkpointMeetingPrepFailure(context, retained.error, { nextStep: "best-draft-persisted" });
      return stopWithRetainedBrief(context, retained.error, context.brief, retained);
    }
    const artifacts = { brief: context.brief, bestDraftVersion: retained.version };
    await checkpointMeetingPrepStage(context, "best-draft-persisted", artifacts);
    return { ...context, ...artifacts };
  }
}

class QualityGateStep extends PipelineStep {
  constructor(deps) {
    super("quality-gate");
    this.qualityRepairRunner = deps.qualityRepairRunner;
    this.repository = deps.repository;
  }

  async process(context) {
    const restored = restoreMeetingPrepStage(context, "quality-completed");
    if (restored) return { ...context, ...restored };
    let repair;
    try {
      repair = await this.qualityRepairRunner.run(context.brief, context, {
        onAttempt: ({ attempt, maxAttempts }) => reportProgress(context, {
          stage: "quality-gate", stageIndex: 5, status: "repairing",
          message: `报告未通过质量门，正在进行第 ${attempt}/${maxAttempts} 轮自动定点修正。`
        })
      });
    } catch (error) {
      return this.retainFailure(context, error);
    }
    if (!repair.ok) return this.retainFailure(context, repair.error);
    const { brief, quality } = repair;
    reportProgress(context, {
      stage: "quality-gate", stageIndex: 5, status: quality.ok ? "completed" : "failed",
      message: `质量检查完成：${quality.score} 分，${quality.findings.length} 个提示。`
    });
    if (!quality.ok) return this.retainBlocked(context, brief, quality);
    const artifacts = { quality, brief: { ...brief, quality } };
    await checkpointMeetingPrepStage(context, "quality-completed", artifacts);
    return { ...context, ...artifacts };
  }

  async retainFailure(context, error) {
    const retained = await retainBrief(this.repository, context.brief);
    await checkpointMeetingPrepFailure(context, error, { nextStep: "quality-completed" });
    return stopWithRetainedBrief(context, error, context.brief, retained);
  }

  async retainBlocked(context, brief, quality) {
    const fatalMessages = quality.findings
      .filter((item) => item.severity === "fatal")
      .map((item) => item.message);
    const detail = fatalMessages.length ? `：${fatalMessages.join("；")}` : "";
    const retainedBrief = { ...brief, status: "needs_attention", quality };
    const retained = await retainBrief(this.repository, retainedBrief);
    const retentionMessage = retained.ok
      ? `；研究草稿已保留为 v${retained.version}`
      : `；研究草稿保留失败：${retained.error}`;
    return {
      ...context,
      quality,
      brief: retainedBrief,
      shouldStop: true,
      result: Result.fail(`会前研究质量检查未通过${detail}${retentionMessage}`, {
        quality,
        brief: retainedBrief,
        version: retained.version || context.bestDraftVersion || 0,
        contentRetained: Boolean(retained.ok || context.bestDraftVersion)
      })
    };
  }
}

class PersistBriefStep extends PipelineStep {
  constructor(deps) {
    super("persist-brief");
    this.repository = deps.repository;
  }

  async process(context) {
    const saved = await this.repository.save(context.brief);
    if (!saved?.ok) {
      return { ...context, shouldStop: true, result: Result.fail(saved?.error || "Meeting brief persistence failed") };
    }
    reportProgress(context, {
      stage: "persist-brief", stageIndex: 6, status: "completed",
      message: `报告已入库，版本 v${saved.version}。`
    });
    await checkpointMeetingPrepStage(context, "completed", {
      brief: context.brief, version: saved.version
    }, { nextStep: "" });
    return {
      ...context,
      result: Result.ok({ brief: { ...context.brief, version: saved.version }, version: saved.version })
    };
  }
}

async function retainBrief(repository, brief) {
  try {
    const saved = await repository?.save?.(brief);
    if (!saved?.ok) return Result.fail(saved?.error || "存储服务未返回成功结果");
    return Result.ok({ version: Number(saved.version || 1) });
  } catch (error) {
    return Result.fail(error);
  }
}

function stopWithRetainedBrief(context, error, brief, retained) {
  return {
    ...context,
    brief,
    shouldStop: true,
    result: Result.fail(error || "会前研究质量修复流程失败", {
      brief,
      version: retained?.version || context.bestDraftVersion || 0,
      contentRetained: Boolean(retained?.ok || context.bestDraftVersion)
    })
  };
}

function reportProgress(context, progress) {
  context.onProgress?.(progress);
}

module.exports = { BuildBriefStep, PersistBestDraftStep, PersistBriefStep, QualityGateStep };
